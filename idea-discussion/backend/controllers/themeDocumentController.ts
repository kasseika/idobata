/**
 * テーマの参考資料を管理するコントローラー（issue #200）
 *
 * 目的: 管理者がテーマに参考資料を添付・一覧・テキスト編集・削除できるようにする。
 *       チャットAIは、登録された資料のテキストを前提知識として参照する。
 * 仕様: テーマのステータスによって、変更できるかと変更履歴の扱いが変わる
 *       （プロンプトの編集ロック・緊急修正APIと同じ考え方）。
 *       - draft: 理由なしで変更できる。変更履歴は残さない
 *       - active: 変更理由（reason）が必須。変更が成功した後で ThemeDocumentChangeLog に履歴を残す
 *       - closed / archived: 変更できない（409）
 *       資料を追加・編集した後のテーマの合計文字数が MAX_THEME_DOCUMENT_TOTAL_CHARS を超える変更は拒否する。
 * 注意: 合計文字数の判定と保存は原子的ではない。同じテーマに同時に資料を追加すると、
 *       わずかに上限を超えうる。管理者だけが操作する画面であり、頻度も低いため許容する。
 */
import type { Request, Response } from "express";
import mongoose from "mongoose";
import {
  MAX_THEME_DOCUMENT_TOTAL_CHARS,
  countThemeDocumentChars,
} from "../constants/themeDocuments.js";
import Theme from "../models/Theme.js";
import ThemeDocument from "../models/ThemeDocument.js";
import ThemeDocumentChangeLog from "../models/ThemeDocumentChangeLog.js";
import {
  extractThemeDocumentText,
  normalizeThemeDocumentText,
} from "../services/themeDocumentTextExtractor.js";
import type {
  IThemeDocument,
  ThemeDocumentChangeAction,
} from "../types/index.js";

/** API が返す参考資料の形 */
interface ThemeDocumentResponse {
  _id: unknown;
  fileName: string;
  fileType: string;
  text: string;
  charCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * 変更の可否の判定結果
 *
 * - allowed: 変更できる。changeLogReason が null でなければ、その理由で変更履歴を残す
 * - rejected: 変更できない。status と message をそのまま応答する
 */
type ChangePermission =
  | { kind: "allowed"; changeLogReason: string | null }
  | { kind: "rejected"; status: number; message: string };

/** 参考資料をAPIの応答の形にする（文字数は保存せず、その都度テキストから数える） */
const toResponse = (
  doc: Pick<
    IThemeDocument,
    "_id" | "fileName" | "fileType" | "text" | "createdAt" | "updatedAt"
  >
): ThemeDocumentResponse => ({
  _id: doc._id,
  fileName: doc.fileName,
  fileType: doc.fileType,
  text: doc.text,
  charCount: countThemeDocumentChars(doc.text),
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

/**
 * リクエストボディから変更理由を取り出す
 *
 * 注意: ボディのない DELETE では req.body が undefined になるため、オブジェクトかどうかから確かめる
 */
const readReason = (body: unknown): string | null => {
  if (typeof body !== "object" || body === null || !("reason" in body)) {
    return null;
  }
  const { reason } = body;
  if (typeof reason !== "string" || reason.trim() === "") {
    return null;
  }
  return reason.trim();
};

/**
 * テーマのステータスと変更理由から、参考資料を変更できるかを判定する
 */
const resolveChangePermission = (
  status: string,
  reason: string | null
): ChangePermission => {
  if (status === "draft") {
    return { kind: "allowed", changeLogReason: null };
  }
  if (status === "active") {
    if (reason === null) {
      return {
        kind: "rejected",
        status: 400,
        message:
          "意見募集中のテーマの参考資料を変更するには、変更理由（reason）が必要です。",
      };
    }
    return { kind: "allowed", changeLogReason: reason };
  }
  return {
    kind: "rejected",
    status: 409,
    message: "意見募集を終えたテーマの参考資料は変更できません。",
  };
};

/**
 * テーマIDを検証してテーマのステータスを読む。見つからなければ応答を返して null を返す
 */
const findThemeStatus = async (
  themeId: string,
  res: Response
): Promise<string | null> => {
  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    res.status(400).json({ message: "テーマIDの形式が不正です。" });
    return null;
  }
  const theme = await Theme.findById(themeId).select("status").lean();
  if (!theme) {
    res.status(404).json({ message: "テーマが見つかりません。" });
    return null;
  }
  return theme.status;
};

/** テーマの参考資料を登録順に読む */
const findDocumentsByTheme = (themeId: string) =>
  ThemeDocument.find({ themeId }).sort({ createdAt: 1 }).lean();

/** 参考資料のテキストの合計文字数を数える */
const sumChars = (docs: Pick<IThemeDocument, "text">[]): number =>
  docs.reduce((total, doc) => total + countThemeDocumentChars(doc.text), 0);

/**
 * 変更後の合計文字数が上限を超えるなら、理由のメッセージを返す
 *
 * @param otherDocsChars - 変更対象以外の資料の合計文字数
 * @param newChars - 変更対象の、変更後の文字数
 */
const describeTotalCharsExceeded = (
  otherDocsChars: number,
  newChars: number
): string | null => {
  if (otherDocsChars + newChars <= MAX_THEME_DOCUMENT_TOTAL_CHARS) {
    return null;
  }
  const remainingChars = Math.max(
    MAX_THEME_DOCUMENT_TOTAL_CHARS - otherDocsChars,
    0
  );
  return `参考資料はテーマ全体で ${MAX_THEME_DOCUMENT_TOTAL_CHARS.toLocaleString("ja-JP")} 字までです。この資料は ${newChars.toLocaleString("ja-JP")} 字で、あと ${remainingChars.toLocaleString("ja-JP")} 字しか登録できません。`;
};

/**
 * 変更履歴を残す（変更が成功した後に呼ぶ。失敗した変更の履歴が残らないようにするため）
 */
const recordChange = async (
  req: Request,
  input: {
    themeId: string;
    documentId: unknown;
    action: ThemeDocumentChangeAction;
    fileName: string;
    previousText?: string;
    newText?: string;
    reason: string;
  }
) => {
  await ThemeDocumentChangeLog.create({ ...input, changedBy: req.user?.id });
};

/**
 * GET /api/themes/:themeId/documents
 * テーマの参考資料の一覧を、文字数・合計文字数・上限つきで返す
 */
export const listThemeDocuments = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  try {
    const status = await findThemeStatus(themeId, res);
    if (status === null) return;

    const docs = await findDocumentsByTheme(themeId);
    return res.status(200).json({
      documents: docs.map(toResponse),
      totalChars: sumChars(docs),
      maxTotalChars: MAX_THEME_DOCUMENT_TOTAL_CHARS,
    });
  } catch (error) {
    console.error(
      "[ThemeDocument] 一覧の取得に失敗: themeId=%s",
      themeId,
      error
    );
    return res.status(500).json({ message: "参考資料の取得に失敗しました。" });
  }
};

/**
 * POST /api/themes/:themeId/documents（multipart: file, reason）
 * 参考資料のテキストを抽出して登録する
 */
export const addThemeDocument = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  try {
    const status = await findThemeStatus(themeId, res);
    if (status === null) return;

    const permission = resolveChangePermission(status, readReason(req.body));
    if (permission.kind === "rejected") {
      return res
        .status(permission.status)
        .json({ message: permission.message });
    }

    const { file } = req;
    if (!file) {
      return res
        .status(400)
        .json({ message: "参考資料のファイル（file）を添付してください。" });
    }

    const extracted = await extractThemeDocumentText(
      file.originalname,
      file.buffer
    );
    if (extracted.isErr()) {
      return res.status(400).json({
        message: extracted.error.message,
        code: extracted.error.code,
      });
    }
    const { fileType, text } = extracted.value;

    const existingDocs = await findDocumentsByTheme(themeId);
    const exceededMessage = describeTotalCharsExceeded(
      sumChars(existingDocs),
      countThemeDocumentChars(text)
    );
    if (exceededMessage !== null) {
      return res.status(400).json({ message: exceededMessage });
    }

    const created = await ThemeDocument.create({
      themeId,
      fileName: file.originalname,
      fileType,
      text,
      createdBy: req.user?.id,
    });
    const createdDoc = created.toObject();

    if (permission.changeLogReason !== null) {
      await recordChange(req, {
        themeId,
        documentId: createdDoc._id,
        action: "add",
        fileName: createdDoc.fileName,
        newText: createdDoc.text,
        reason: permission.changeLogReason,
      });
    }

    return res.status(201).json(toResponse(createdDoc));
  } catch (error) {
    console.error(
      "[ThemeDocument] 資料の登録に失敗: themeId=%s",
      themeId,
      error
    );
    return res.status(500).json({ message: "参考資料の登録に失敗しました。" });
  }
};

/**
 * PUT /api/themes/:themeId/documents/:documentId（body: text, reason）
 * 参考資料のテキストを編集する（公開前の個人名の削除や、文字化けの修正のため）
 */
export const updateThemeDocument = async (req: Request, res: Response) => {
  const { themeId, documentId } = req.params;
  try {
    const status = await findThemeStatus(themeId, res);
    if (status === null) return;

    const permission = resolveChangePermission(status, readReason(req.body));
    if (permission.kind === "rejected") {
      return res
        .status(permission.status)
        .json({ message: permission.message });
    }

    const inputText: unknown = req.body?.text;
    if (typeof inputText !== "string") {
      return res
        .status(400)
        .json({ message: "text は文字列で指定してください。" });
    }
    const text = normalizeThemeDocumentText(inputText);
    if (text === "") {
      return res.status(400).json({
        message: "参考資料のテキストを空にはできません。削除してください。",
      });
    }

    if (!mongoose.Types.ObjectId.isValid(documentId)) {
      return res.status(404).json({ message: "参考資料が見つかりません。" });
    }
    const docs = await findDocumentsByTheme(themeId);
    const target = docs.find((doc) => String(doc._id) === documentId);
    if (!target) {
      return res.status(404).json({ message: "参考資料が見つかりません。" });
    }

    // 意見募集中に内容の変わらない編集を受け付けると、意味のない変更履歴が残るため拒否する
    if (permission.changeLogReason !== null && text === target.text) {
      return res.status(400).json({
        message:
          "テキストが変わっていません。変更がある場合だけ保存してください。",
      });
    }

    const exceededMessage = describeTotalCharsExceeded(
      sumChars(docs) - countThemeDocumentChars(target.text),
      countThemeDocumentChars(text)
    );
    if (exceededMessage !== null) {
      return res.status(400).json({ message: exceededMessage });
    }

    const updated = await ThemeDocument.findOneAndUpdate(
      { _id: documentId, themeId },
      { $set: { text } },
      { new: true }
    ).lean();
    if (!updated) {
      return res.status(404).json({ message: "参考資料が見つかりません。" });
    }

    if (permission.changeLogReason !== null) {
      await recordChange(req, {
        themeId,
        documentId: updated._id,
        action: "update",
        fileName: updated.fileName,
        previousText: target.text,
        newText: updated.text,
        reason: permission.changeLogReason,
      });
    }

    return res.status(200).json(toResponse(updated));
  } catch (error) {
    console.error(
      "[ThemeDocument] 資料の編集に失敗: themeId=%s documentId=%s",
      themeId,
      documentId,
      error
    );
    return res.status(500).json({ message: "参考資料の編集に失敗しました。" });
  }
};

/**
 * DELETE /api/themes/:themeId/documents/:documentId（body: reason）
 * 参考資料を削除する
 */
export const deleteThemeDocument = async (req: Request, res: Response) => {
  const { themeId, documentId } = req.params;
  try {
    const status = await findThemeStatus(themeId, res);
    if (status === null) return;

    const permission = resolveChangePermission(status, readReason(req.body));
    if (permission.kind === "rejected") {
      return res
        .status(permission.status)
        .json({ message: permission.message });
    }

    if (!mongoose.Types.ObjectId.isValid(documentId)) {
      return res.status(404).json({ message: "参考資料が見つかりません。" });
    }
    const target = await ThemeDocument.findOne({
      _id: documentId,
      themeId,
    }).lean();
    if (!target) {
      return res.status(404).json({ message: "参考資料が見つかりません。" });
    }

    const { deletedCount } = await ThemeDocument.deleteOne({
      _id: documentId,
      themeId,
    });
    if (deletedCount === 0) {
      return res.status(404).json({ message: "参考資料が見つかりません。" });
    }

    if (permission.changeLogReason !== null) {
      await recordChange(req, {
        themeId,
        documentId: target._id,
        action: "delete",
        fileName: target.fileName,
        previousText: target.text,
        reason: permission.changeLogReason,
      });
    }

    return res.status(204).send();
  } catch (error) {
    console.error(
      "[ThemeDocument] 資料の削除に失敗: themeId=%s documentId=%s",
      themeId,
      documentId,
      error
    );
    return res.status(500).json({ message: "参考資料の削除に失敗しました。" });
  }
};
