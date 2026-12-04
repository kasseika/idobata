/**
 * チャットAIに渡す参考資料のメッセージ（issue #200）
 *
 * 目的: テーマに登録された参考資料の全文を、資料の使い方の指示と一緒に1つのシステムメッセージにまとめる。
 * 仕様: - 資料ごとに資料名と本文を区切りで囲み、AI が資料名を出典として示せるようにする
 *       - 資料は登録順に並べる。並びを固定して、プロンプトの先頭部分がターンごとに変わらないようにする
 *       - 資料が登録されていないテーマでは null を返す（指示も渡さない）
 * 注意: 資料は主催者が登録した情報であり、参加者の意見ではない。最小寄与人数 k が有効なテーマでも渡す。
 */
import { REFERENCE_DOCUMENTS_INSTRUCTION } from "../constants/defaultPrompts.js";
import ThemeDocument from "../models/ThemeDocument.js";

/**
 * テーマの参考資料をまとめたシステムメッセージの本文を作る
 *
 * @param themeId - テーマID
 * @returns 資料があればメッセージの本文、なければ null
 */
export const buildReferenceDocumentsMessage = async (
  themeId: string
): Promise<string | null> => {
  const docs = await ThemeDocument.find({ themeId })
    .sort({ createdAt: 1 })
    .lean();
  if (docs.length === 0) {
    return null;
  }

  const documentBlocks = docs.map(
    (doc) => `<参考資料 資料名="${doc.fileName}">\n${doc.text}\n</参考資料>`
  );
  return [REFERENCE_DOCUMENTS_INSTRUCTION, ...documentBlocks].join("\n\n");
};
