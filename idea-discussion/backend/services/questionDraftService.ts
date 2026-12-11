/**
 * 下書きの重要論点の公開・削除サービス（issue #272）
 *
 * 目的: 生成した重要論点を、管理者が確認してから公開できるようにする。公開前の論点は自由に整えられ、
 *       公開後の論点は参加者が見た・会話した可能性があるため削除させない。
 * 公開: 下書き（status: draft）の論点を公開中（published）にする。
 * 削除: 下書きの論点だけを、ひもづくデータとともに物理削除する。
 *   削除対象: 論点にひもづくリンク（QuestionLink）・レポート例（ReportExample）・討論分析（DebateAnalysis）・
 *             ダイジェスト（DigestDraft）・政策ドラフト（PolicyDraft）・ビジュアルレポート（QuestionVisualReport）、
 *             論点への「気になる」（Like）、論点本体（SharpQuestion）。
 *             下書きではレポート類を生成できないため、通常は残っていないが、念のため消す。
 *   削除しないもの: 論点にひもづくチャットスレッド（下書きは参加者に見せないため、通常は存在しない。
 *                   存在しても参加者の会話であり、抽出した課題・解決策の出どころのため残す）、
 *                   python-service（ChromaDB）の埋め込みベクトル（本文を含まず、削除APIがないため）。
 * 注意: 状態を持たない既存の論点は公開中として扱う（constants/questionStatuses.ts）。
 *       削除では関連データを先に消し、論点本体は最後に消す。途中で失敗した場合は論点が残るため、
 *       管理者が削除を再実行すれば残りを削除しきれる（テーマ削除 themeDeletionService.ts と同じ方針）。
 */

import { isParticipantVisibleQuestion } from "../constants/questionStatuses.js";
import DebateAnalysis from "../models/DebateAnalysis.js";
import DigestDraft from "../models/DigestDraft.js";
import Like from "../models/Like.js";
import PolicyDraft from "../models/PolicyDraft.js";
import QuestionLink from "../models/QuestionLink.js";
import QuestionVisualReport from "../models/QuestionVisualReport.js";
import ReportExample from "../models/ReportExample.js";
import SharpQuestion from "../models/SharpQuestion.js";

/**
 * 下書きの論点への操作の結果
 * - done: 公開した・削除した
 * - notFound: URL のテーマに属する論点が見つからない
 * - notDraft: 公開済みの論点のため、操作できない
 */
export type DraftQuestionOperationResult = "done" | "notFound" | "notDraft";

/**
 * テーマに属する論点を探し、下書きかどうかを判定する
 *
 * @returns 下書きなら null、そうでなければ操作の結果（notFound / notDraft）
 */
const rejectUnlessDraft = async (
  themeId: string,
  questionId: string
): Promise<DraftQuestionOperationResult | null> => {
  // 別のテーマの論点を、URL のテーマ経由で操作できないようにする
  const question = await SharpQuestion.findOne({ _id: questionId, themeId })
    .select("status")
    .lean();
  if (!question) {
    return "notFound";
  }
  return isParticipantVisibleQuestion(question) ? "notDraft" : null;
};

/**
 * テーマに属する下書きの論点を公開する
 *
 * @param themeId 論点が属するテーマのID（呼び出し側で ObjectId 形式であることを検証済みであること）
 * @param questionId 公開する論点のID（同上）
 * @returns 操作の結果
 */
export const publishDraftQuestion = async (
  themeId: string,
  questionId: string
): Promise<DraftQuestionOperationResult> => {
  const rejection = await rejectUnlessDraft(themeId, questionId);
  if (rejection) {
    return rejection;
  }
  await SharpQuestion.updateOne(
    { _id: questionId, status: "draft" },
    { $set: { status: "published" } }
  );
  return "done";
};

/**
 * テーマに属する下書きの論点を、ひもづくデータとともに削除する
 *
 * @param themeId 論点が属するテーマのID（呼び出し側で ObjectId 形式であることを検証済みであること）
 * @param questionId 削除する論点のID（同上）
 * @returns 操作の結果
 * @throws いずれかの削除に失敗した場合は、その例外をそのまま送出する（論点本体は残る）
 */
export const deleteDraftQuestionWithRelatedData = async (
  themeId: string,
  questionId: string
): Promise<DraftQuestionOperationResult> => {
  const rejection = await rejectUnlessDraft(themeId, questionId);
  if (rejection) {
    return rejection;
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

  // 確認の後に公開されていた場合に備え、下書きのままのときだけ消す
  await SharpQuestion.deleteOne({ _id: questionId, status: "draft" });
  return "done";
};
