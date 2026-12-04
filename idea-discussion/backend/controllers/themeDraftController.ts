/**
 * 参考資料からテーマ設定の下書きを作るコントローラー（issue #201）
 *
 * 目的: 管理画面の「資料から作る」流れを支える。
 *       - createUntitledTheme: 仮のタイトル（「無題のテーマ」）で draft のテーマを作る。
 *         参考資料の API はテーマIDを必要とするため、資料を添付する前にテーマを作る
 *       - createThemeDraft: テーマの参考資料から、タイトル・説明・タグの下書きを AI に作らせて返す
 * 仕様: 下書きを作れるのは draft のテーマだけで、参考資料が1つ以上必要である。
 *       下書きは返すだけで保存しない。管理者が確認して、テーマの更新 API で保存する。
 * 注意: 仮のタイトルの番号は、既存のタイトルを読んでから決める。同時に作ると同じタイトルになりうるが、
 *       タイトルの一意制約で後の方が失敗する（409）。管理者だけが操作し頻度も低いため、再試行はしない。
 */
import type { Request, Response } from "express";
import mongoose from "mongoose";
import {
  MAX_THEME_DRAFT_PURPOSE_CHARS,
  UNTITLED_THEME_TITLE_PATTERN,
  pickUntitledThemeTitle,
} from "../constants/themeDraft.js";
import Theme from "../models/Theme.js";
import ThemeDocument from "../models/ThemeDocument.js";
import { generateThemeDraft } from "../services/themeDraftGenerator.js";

/** MongoDB の一意制約違反のエラーコード */
const DUPLICATE_KEY_ERROR_CODE = 11000;

/** 値が MongoDB の一意制約違反のエラーかを判定する */
const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === DUPLICATE_KEY_ERROR_CODE;

/**
 * 仮のタイトルで draft のテーマを作る
 *
 * タイトルは「無題のテーマ」。使われていれば、空いている一番小さい番号を付ける（「無題のテーマ 2」など）。
 */
export const createUntitledTheme = async (_req: Request, res: Response) => {
  try {
    const existing = await Theme.find({
      title: { $regex: UNTITLED_THEME_TITLE_PATTERN },
    })
      .select("title")
      .lean();
    const title = pickUntitledThemeTitle(existing.map((theme) => theme.title));
    const theme = await Theme.create({ title, status: "draft" });
    return res.status(201).json(theme);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({
        message:
          "同じタイトルのテーマが同時に作られました。もう一度お試しください。",
      });
    }
    console.error(
      "[ThemeDraft] 仮のタイトルのテーマを作れませんでした:",
      error
    );
    return res.status(500).json({ message: "テーマの作成に失敗しました。" });
  }
};

/**
 * テーマの参考資料から、タイトル・説明・タグの下書きを作って返す
 *
 * リクエストボディ: { purpose?: string }（参加者に聞きたいこと。MAX_THEME_DRAFT_PURPOSE_CHARS 字まで）
 * 応答: 200 { title, description, tags } / 400 入力が不正 / 404 テーマがない /
 *       409 draft でない・参考資料がない / 502 AI の呼び出しの失敗・出力の形の誤り
 */
export const createThemeDraft = async (req: Request, res: Response) => {
  const { themeId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "テーマIDの形式が不正です。" });
  }

  const purpose: unknown = req.body?.purpose ?? "";
  if (typeof purpose !== "string") {
    return res
      .status(400)
      .json({ message: "参加者に聞きたいことは文字列で指定してください。" });
  }
  if (Array.from(purpose).length > MAX_THEME_DRAFT_PURPOSE_CHARS) {
    return res.status(400).json({
      message: `参加者に聞きたいことは ${MAX_THEME_DRAFT_PURPOSE_CHARS.toLocaleString("ja-JP")} 字までです。`,
    });
  }

  try {
    const theme = await Theme.findById(themeId).select("status").lean();
    if (!theme) {
      return res.status(404).json({ message: "テーマが見つかりません。" });
    }
    if (theme.status !== "draft") {
      return res.status(409).json({
        message: "AIで下書きを作れるのは、下書き（draft）のテーマだけです。",
      });
    }

    const documents = await ThemeDocument.find({ themeId })
      .sort({ createdAt: 1 })
      .lean();
    if (documents.length === 0) {
      return res.status(409).json({
        message: "参考資料を添付してから、下書きを作ってください。",
      });
    }

    let draft: Awaited<ReturnType<typeof generateThemeDraft>>;
    try {
      draft = await generateThemeDraft(documents, purpose);
    } catch (error) {
      console.error(
        "[ThemeDraft] AI の呼び出しに失敗しました: themeId=%s",
        themeId,
        error
      );
      return res.status(502).json({
        message:
          "AIで下書きを作れませんでした。時間をおいて、もう一度お試しください。",
      });
    }
    if (draft === null) {
      console.error(
        "[ThemeDraft] AI の出力の形が正しくありません: themeId=%s",
        themeId
      );
      return res.status(502).json({
        message:
          "AIの出力が下書きの形になっていませんでした。もう一度お試しください。",
      });
    }
    return res.status(200).json(draft);
  } catch (error) {
    console.error(
      "[ThemeDraft] 下書きの準備に失敗しました: themeId=%s",
      themeId,
      error
    );
    return res.status(500).json({ message: "下書きの作成に失敗しました。" });
  }
};
