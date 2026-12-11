/**
 * 重要論点の状態（公開・下書き）に関する定数と判定
 *
 * 目的: 生成した重要論点を、管理者が確認して公開するまで参加者に見せない仕組み（issue #272）の
 *       規則を1か所にまとめる。
 * 仕様:
 *   - draft: 生成したばかりの論点。参加者には見せず、管理者は公開・削除できる
 *   - published: 公開中の論点。参加者に見せ、削除はできない
 *   - 状態を持たない既存の論点（この仕組みより前に生成したもの）は、公開中として扱う
 * 注意: DB に依存しない判定だけを置く（ルーター・ミドルウェアから、モデルを読み込まずに使えるようにする）。
 */
import type { ISharpQuestion } from "../types/index.js";

/** 重要論点の状態の一覧 */
export const QUESTION_STATUSES = ["draft", "published"] as const;

/** 重要論点の状態 */
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

/**
 * 参加者に見せてよい重要論点の検索条件
 *
 * 注意: 状態を持たない既存の論点も含めるため、「下書きでない」ことを条件にする。
 *       参加者向けの検索では、テーマ ID などの条件にこの条件を足して使う。
 */
export const participantVisibleQuestionCondition = {
  status: { $ne: "draft" },
} as const;

/**
 * 参加者に見せてよい重要論点かを判定する
 *
 * @param question - 判定する論点（状態だけを持てばよい）
 * @returns 下書きでなければ true（状態を持たない既存の論点も true）
 */
export const isParticipantVisibleQuestion = (
  question: Pick<ISharpQuestion, "status">
): boolean => question.status !== "draft";

/**
 * 論点の状態を、状態を持たない既存の論点も含めて確定する
 *
 * 目的: エクスポート・インポートでファイルに書く・読む状態を、必ずどちらかに決める。
 * @param status - 論点が持つ状態（既存の論点では undefined）
 * @returns 状態があればその状態、無ければ公開中
 */
export const resolveQuestionStatus = (
  status: QuestionStatus | undefined
): QuestionStatus => status ?? "published";
