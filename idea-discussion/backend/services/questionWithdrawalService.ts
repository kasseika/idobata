/**
 * 公開中の重要論点の取り下げサービス（issue #272）
 *
 * 目的: 公開後の論点は参加者が見た・会話した可能性があるため削除させず、理由を書いて取り下げさせる。
 *       取り下げた論点は、新しい会話・「気になる」・レポート類の生成・集計の対象から外す
 *       （判定は constants/questionStatuses.ts の isActiveQuestion / activeQuestionCondition）。
 * 仕様: 公開中（状態を持たない既存の論点を含む）の論点の状態を withdrawn にし、
 *       取り下げの記録（理由・日時・管理者）を付ける。論点と、ひもづくデータ（リンク・レポート類・
 *       「気になる」・チャット）は削除しない。
 * 注意: 確認と更新を1回の条件付き更新で行い、取り下げ済みの論点の記録を書き換えない。
 */
import type { Types } from "mongoose";
import SharpQuestion from "../models/SharpQuestion.js";

/**
 * 取り下げの結果
 * - done: 取り下げた
 * - notFound: URL のテーマに属する論点が見つからない
 * - draft: 下書きのため取り下げられない（下書きは削除で整理する）
 * - alreadyWithdrawn: すでに取り下げられている
 */
export type QuestionWithdrawalResult =
  | "done"
  | "notFound"
  | "draft"
  | "alreadyWithdrawn";

/**
 * テーマに属する公開中の論点を取り下げる
 *
 * @param themeId 論点が属するテーマのID（呼び出し側で ObjectId 形式であることを検証済みであること）
 * @param questionId 取り下げる論点のID（同上）
 * @param reason 取り下げの理由（呼び出し側で空でないこと・長さを検証済みであること）
 * @param withdrawnBy 取り下げる管理者の ID
 * @returns 取り下げの結果
 */
export const withdrawPublishedQuestion = async (
  themeId: string,
  questionId: string,
  reason: string,
  withdrawnBy: Types.ObjectId
): Promise<QuestionWithdrawalResult> => {
  const { matchedCount } = await SharpQuestion.updateOne(
    // 状態を持たない既存の論点も公開中として取り下げられるよう、「下書き・取り下げでない」ことを条件にする
    { _id: questionId, themeId, status: { $nin: ["draft", "withdrawn"] } },
    {
      $set: {
        status: "withdrawn",
        withdrawal: { reason, withdrawnAt: new Date(), withdrawnBy },
      },
    }
  );
  if (matchedCount > 0) {
    return "done";
  }

  // 当たらなかった理由を調べる。別のテーマの論点は、URL のテーマ経由で操作できないようにする
  const question = await SharpQuestion.findOne({ _id: questionId, themeId })
    .select("status")
    .lean();
  if (!question) {
    return "notFound";
  }
  return question.status === "draft" ? "draft" : "alreadyWithdrawn";
};
