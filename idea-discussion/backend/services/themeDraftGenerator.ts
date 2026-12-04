/**
 * 参考資料からテーマ設定の下書きを作る（issue #201）
 *
 * 目的: テーマに登録された参考資料の全文と、管理者が書いた「参加者に聞きたいこと」から、
 *       タイトル・説明・タグの下書きを LLM で作る。
 * 仕様: - 資料は登録順に、資料名つきで渡す
 *       - 資料の合計文字数は、添付の時点でテーマ全体で MAX_THEME_DOCUMENT_TOTAL_CHARS までに
 *         制限されているため、ここでは切り詰めない
 *       - 出力の形が違うときは null を返す（壊れた下書きを返さない）
 * 注意: テーマは保存しない。下書きを確認して保存するのは管理者である。
 *       LLM の呼び出しの失敗は、呼び出し元へそのまま送出する。
 */
import {
  THEME_DRAFT_INSTRUCTION,
  THEME_DRAFT_MODEL,
  type ThemeDraft,
  parseThemeDraft,
} from "../constants/themeDraft.js";
import { callLLM } from "./llmService.js";

/** 下書きの材料にする参考資料 */
interface ThemeDraftSourceDocument {
  fileName: string;
  text: string;
}

/**
 * 参考資料と「参加者に聞きたいこと」から、テーマ設定の下書きを作る
 *
 * @param documents - テーマの参考資料（登録順）
 * @param purpose - 管理者が書いた「参加者に聞きたいこと」。書かれていなければ空文字
 * @returns 正しい形の下書き。AI の出力の形が違えば null
 */
export const generateThemeDraft = async (
  documents: ThemeDraftSourceDocument[],
  purpose: string
): Promise<ThemeDraft | null> => {
  const documentsContent = documents
    .map(
      (doc) => `<参考資料 資料名="${doc.fileName}">\n${doc.text}\n</参考資料>`
    )
    .join("\n\n");
  const purposeContent =
    purpose.trim() === ""
      ? "<参加者に聞きたいこと>（主催者は書いていません）</参加者に聞きたいこと>"
      : `<参加者に聞きたいこと>\n${purpose.trim()}\n</参加者に聞きたいこと>`;

  const output = await callLLM(
    [
      { role: "system", content: THEME_DRAFT_INSTRUCTION },
      { role: "user", content: `${documentsContent}\n\n${purposeContent}` },
    ],
    true,
    THEME_DRAFT_MODEL
  );
  return parseThemeDraft(output);
};
