/**
 * 下書きの重要論点の公開と、古い公開中の論点のまとめての取り下げ（issue #293）
 *
 * 目的: 論点を作り直したとき、新しい下書きを公開する1回の操作で、古い公開中の論点を取り下げられるようにする。
 * 仕様:
 *   - 取り下げる論点は、公開の前にまとめて確かめる。URL のテーマに属する公開中の論点
 *     （状態を持たない既存の論点を含む）でないものが1つでもあれば、公開も取り下げも行わない
 *   - 公開を先に行い、その後で取り下げる。取り下げを先にすると、途中で失敗したときに
 *     参加者に見える論点が0件になりうるため
 *   - 公開後の取り下げが一部失敗しても、公開は戻さない。失敗した論点を返し、管理者が個別に取り下げ直せるようにする
 * 注意: ID の形式・重複・理由の長さは、呼び出し側（コントローラー）で検証済みであること。
 *       公開そのものと取り下げそのものの規則は、questionDraftService.ts と questionWithdrawalService.ts に従う。
 */
import type { Types } from "mongoose";
import { activeQuestionCondition } from "../constants/questionStatuses.js";
import SharpQuestion from "../models/SharpQuestion.js";
import {
  type DraftQuestionOperationResult,
  publishDraftQuestion,
} from "./questionDraftService.js";
import { withdrawPublishedQuestion } from "./questionWithdrawalService.js";

/** 公開と同時に取り下げる論点と、その理由・操作した管理者 */
export interface WithdrawalOnPublish {
  questionIds: string[];
  reason: string;
  withdrawnBy: Types.ObjectId;
}

/**
 * 公開と取り下げの結果
 * - invalidWithdrawalTargets: 取り下げる論点に、URL のテーマに属する公開中の論点でないものがある（何も変えていない）
 * - publishRejected: 下書きを公開できなかった（取り下げも行っていない）
 * - done: 公開した。failedWithdrawalQuestionIds は、取り下げに失敗した論点
 */
type PublishWithWithdrawalsResult =
  | { kind: "invalidWithdrawalTargets" }
  | {
      kind: "publishRejected";
      reason: Exclude<DraftQuestionOperationResult, "done">;
    }
  | { kind: "done"; failedWithdrawalQuestionIds: string[] };

/**
 * 取り下げる論点が、すべて URL のテーマに属する公開中の論点かを確かめる
 *
 * @param questionIds 重複のない論点 ID の一覧
 */
const areAllActiveQuestionsOfTheme = async (
  themeId: string,
  questionIds: string[]
): Promise<boolean> => {
  const found = await SharpQuestion.find({
    _id: { $in: questionIds },
    themeId,
    ...activeQuestionCondition,
  })
    .select("_id")
    .lean();
  return found.length === questionIds.length;
};

/**
 * 下書きの論点を公開し、指定した公開中の論点を同じ理由で取り下げる
 *
 * @param themeId 論点が属するテーマのID（ObjectId 形式であることを検証済みであること）
 * @param questionId 公開する下書きの論点のID（同上）
 * @param withdrawal 取り下げる論点と理由。取り下げない場合は null
 * @returns 公開と取り下げの結果
 * @throws 確認・公開で DB の操作に失敗した場合（取り下げの失敗は例外にせず、結果で返す）
 */
export const publishDraftQuestionWithWithdrawals = async (
  themeId: string,
  questionId: string,
  withdrawal: WithdrawalOnPublish | null
): Promise<PublishWithWithdrawalsResult> => {
  if (
    withdrawal &&
    !(await areAllActiveQuestionsOfTheme(themeId, withdrawal.questionIds))
  ) {
    return { kind: "invalidWithdrawalTargets" };
  }

  const publishResult = await publishDraftQuestion(themeId, questionId);
  if (publishResult !== "done") {
    return { kind: "publishRejected", reason: publishResult };
  }

  if (!withdrawal) {
    return { kind: "done", failedWithdrawalQuestionIds: [] };
  }

  // 公開は済んでいるため、1件の失敗で残りの取り下げを止めない
  const failedWithdrawalQuestionIds: string[] = [];
  for (const targetId of withdrawal.questionIds) {
    try {
      const result = await withdrawPublishedQuestion(
        themeId,
        targetId,
        withdrawal.reason,
        withdrawal.withdrawnBy
      );
      if (result !== "done") {
        // 確認の後に、別の操作で取り下げられた場合など
        failedWithdrawalQuestionIds.push(targetId);
      }
    } catch (error) {
      console.error(
        "[QuestionPublication] Failed to withdraw question %s of theme %s after publishing %s:",
        targetId,
        themeId,
        questionId,
        error
      );
      failedWithdrawalQuestionIds.push(targetId);
    }
  }
  return { kind: "done", failedWithdrawalQuestionIds };
};
