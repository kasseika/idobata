/**
 * 重要論点の作り直しサービス（issue #293）
 *
 * 目的: 再生成のたびに論点が積み上がらないよう、生成した論点でテーマの古い下書きを置き換える。
 * 手順: 1. テーマに生成中の印（questionGenerationStartedAt）を条件付き更新で付ける。
 *          期限内の印があれば、生成せずに断る（同じテーマの生成を同時に走らせない）
 *       2. 論点を生成し、下書きとして保存する（generateSharpQuestions）
 *       3. テーマの下書きのうち、この生成を始める前からあった、今回保存した論点以外のものを、
 *          ひもづくデータとともに削除する
 *       4. 成功しても失敗しても、自分が付けた印を外す（外すのに失敗しても、結果・元のエラーは変えない）
 * 仕様: 公開中（状態を持たない既存の論点を含む）・取り下げた論点には触れない。
 *       今回の生成で、文が同じ既存の下書きが返った場合は、今回保存した論点として残す。
 *       生成に失敗したとき（generateSharpQuestions は1件も保存できなければ例外を投げる）は、古い下書きを残す。
 * 注意: 印を付けたままサーバーが止まった場合に備え、QUESTION_GENERATION_LOCK_TTL_MS を過ぎた印は無いものとして扱う。
 *       期限切れの印で別の生成が後から始まっても、その生成が保存した下書きは、作られた時刻で削除の対象から外す。
 *       下書きの削除が途中で失敗した場合は例外を送出する。削除の印の付いた下書きが残るため、管理者が削除をやり直せる。
 */
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";
import { generateSharpQuestions } from "../workers/questionGenerator.js";
import { deleteDraftQuestionWithRelatedData } from "./questionDraftService.js";

/**
 * 生成中の印の期限（ミリ秒）
 *
 * 注意: LLM の呼び出しとクラスタリングにかかる時間より十分長くする。
 *       これより長く生成が続くと、2つ目の生成を受け付けてしまう。
 */
export const QUESTION_GENERATION_LOCK_TTL_MS = 15 * 60 * 1000;

/**
 * 作り直しの結果
 * - themeNotFound: テーマが無い
 * - inProgress: 同じテーマの生成が進行中のため、生成しなかった
 * - done: 生成した。savedCount は今回保存した論点の数、replacedDraftCount は削除した古い下書きの数
 */
export type QuestionRegenerationResult =
  | { kind: "themeNotFound" }
  | { kind: "inProgress" }
  | { kind: "done"; savedCount: number; replacedDraftCount: number };

/**
 * テーマに生成中の印を付ける
 *
 * @returns 印を付けられたら、その時刻（印を外すときの照合に使う）。付けられなければ null
 */
const acquireGenerationLock = async (themeId: string): Promise<Date | null> => {
  const startedAt = new Date();
  const expiredBefore = new Date(
    startedAt.getTime() - QUESTION_GENERATION_LOCK_TTL_MS
  );
  const { matchedCount } = await Theme.updateOne(
    {
      _id: themeId,
      // 印が無い（既存のテーマでは項目自体が無い）か、期限を過ぎた印だけを上書きする
      $or: [
        { questionGenerationStartedAt: null },
        { questionGenerationStartedAt: { $lt: expiredBefore } },
      ],
    },
    { $set: { questionGenerationStartedAt: startedAt } }
  );
  return matchedCount > 0 ? startedAt : null;
};

/**
 * 自分が付けた生成中の印を外す
 *
 * 注意: 期限切れで別の生成が印を付け直していた場合は、その印を外さない。
 *       外すのに失敗しても例外にせず、ログに残す。生成の結果や元のエラーを上書きしないためで、
 *       残った印は QUESTION_GENERATION_LOCK_TTL_MS を過ぎれば無いものとして扱われる。
 */
const releaseGenerationLock = async (
  themeId: string,
  startedAt: Date
): Promise<void> => {
  try {
    await Theme.updateOne(
      { _id: themeId, questionGenerationStartedAt: startedAt },
      { $set: { questionGenerationStartedAt: null } }
    );
  } catch (error) {
    console.error(
      "[QuestionRegeneration] Failed to release the generation lock of theme %s:",
      themeId,
      error
    );
  }
};

/**
 * テーマの下書きのうち、生成を始める前からあり、残す論点でないものを削除する
 *
 * @param keepIds 残す論点の ID（今回保存した論点。文が同じで再利用した古い下書きを含む）
 * @param startedAt この生成を始めた時刻。これ以降に作られた下書き（別の生成が保存したもの）は消さない
 * @returns 削除した下書きの数
 */
const deleteStaleDrafts = async (
  themeId: string,
  keepIds: string[],
  startedAt: Date
): Promise<number> => {
  const staleDrafts = await SharpQuestion.find({
    themeId,
    status: "draft",
    _id: { $nin: keepIds },
    createdAt: { $lt: startedAt },
  })
    .select("_id")
    .lean();

  let deletedCount = 0;
  for (const draft of staleDrafts) {
    // 削除の直前に公開・削除された下書き（notDraft・notFound）は、数えずに残す
    const result = await deleteDraftQuestionWithRelatedData(
      themeId,
      String(draft._id)
    );
    if (result === "done") {
      deletedCount++;
    }
  }
  return deletedCount;
};

/**
 * テーマの重要論点を作り直す（生成した論点で、古い下書きを置き換える）
 *
 * @param themeId 論点を作り直すテーマの ID（呼び出し側で ObjectId 形式であることを検証済みであること）
 * @returns 作り直しの結果
 * @throws 生成または古い下書きの削除に失敗した場合（生成に失敗したときは、古い下書きを残す）
 */
export const regenerateQuestions = async (
  themeId: string
): Promise<QuestionRegenerationResult> => {
  const startedAt = await acquireGenerationLock(themeId);
  if (!startedAt) {
    // 印を付けられなかった理由を調べる
    const theme = await Theme.exists({ _id: themeId });
    return theme ? { kind: "inProgress" } : { kind: "themeNotFound" };
  }

  try {
    const savedIds = await generateSharpQuestions(themeId);
    const replacedDraftCount = await deleteStaleDrafts(
      themeId,
      savedIds,
      startedAt
    );
    console.log(
      `[QuestionRegeneration] Saved ${savedIds.length} questions and replaced ${replacedDraftCount} drafts for theme ${themeId}.`
    );
    return { kind: "done", savedCount: savedIds.length, replacedDraftCount };
  } finally {
    await releaseGenerationLock(themeId, startedAt);
  }
};
