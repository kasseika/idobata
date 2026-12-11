/**
 * 重要論点の削除サービス（issue #272）
 *
 * 目的: 管理者が重要論点を1つ削除するとき、論点と、論点にひもづくデータをまとめて削除する。
 *       「さらに生成する」で増えすぎた論点を整理できるようにするため。
 * 削除対象: 論点にひもづくリンク（QuestionLink）・レポート例（ReportExample）・討論分析（DebateAnalysis）・
 *           ダイジェスト（DigestDraft）・政策ドラフト（PolicyDraft）・ビジュアルレポート（QuestionVisualReport）、
 *           論点への「気になる」（Like）、論点本体（SharpQuestion）。
 * 削除しないもの: 論点にひもづくチャットスレッド（参加者の会話。そこから抽出された課題・解決策の
 *                 出どころであり、テーマ全体の意見として残すため）、
 *                 python-service（ChromaDB）の埋め込みベクトル（本文を含まず、削除APIがないため。
 *                 検索は論点 ID で絞り込むので、論点が消えれば参照されない）。
 * 注意: 物理削除であり、元に戻せない。関連データを先に消し、論点本体は最後に消す。
 *       途中で失敗した場合は論点が残るため、管理者が削除を再実行すれば残りを削除しきれる
 *       （各削除は何度実行しても同じ結果になる）。テーマ削除（themeDeletionService.ts）と同じ方針である。
 */

import DebateAnalysis from "../models/DebateAnalysis.js";
import DigestDraft from "../models/DigestDraft.js";
import Like from "../models/Like.js";
import PolicyDraft from "../models/PolicyDraft.js";
import QuestionLink from "../models/QuestionLink.js";
import QuestionVisualReport from "../models/QuestionVisualReport.js";
import ReportExample from "../models/ReportExample.js";
import SharpQuestion from "../models/SharpQuestion.js";

/**
 * テーマに属する重要論点を、ひもづくデータとともに削除する
 *
 * @param themeId 論点が属するテーマのID（呼び出し側で ObjectId 形式であることを検証済みであること）
 * @param questionId 削除する論点のID（呼び出し側で ObjectId 形式であることを検証済みであること）
 * @returns 論点を削除した場合は true。テーマに属する論点が見つからない場合は何もせず false
 * @throws いずれかの削除に失敗した場合は、その例外をそのまま送出する（論点本体は残る）
 */
export const deleteQuestionWithRelatedData = async (
  themeId: string,
  questionId: string
): Promise<boolean> => {
  // 別のテーマの論点を、URL のテーマ経由で消せないようにする
  const question = await SharpQuestion.findOne({ _id: questionId, themeId })
    .select("_id")
    .lean();
  if (!question) {
    return false;
  }

  const byQuestion = { questionId };
  await Promise.all([
    QuestionLink.deleteMany(byQuestion),
    ReportExample.deleteMany(byQuestion),
    DebateAnalysis.deleteMany(byQuestion),
    DigestDraft.deleteMany(byQuestion),
    PolicyDraft.deleteMany(byQuestion),
    QuestionVisualReport.deleteMany(byQuestion),
    Like.deleteMany({ targetType: "question", targetId: questionId }),
  ]);

  await SharpQuestion.deleteOne({ _id: questionId });
  return true;
};
