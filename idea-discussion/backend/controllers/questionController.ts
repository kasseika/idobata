/**
 * 質問コントローラー
 *
 * 目的: 重要論点の詳細取得・下書きの公開と削除（issue #272）および各種レポート生成トリガーAPIを提供する。
 * 注意: 最小寄与人数 k が有効なテーマでは、k 人未満しか寄与していない重要論点を返さず、
 *       個々の課題文・解決策文も返さない（issue #146）。
 *       関連する課題・解決策には、リクエストした参加者（クエリの userId）自身の意見かどうかを isMine で付ける（issue #177）。
 */

import type { Request, Response } from "express";
import mongoose from "mongoose";
import { hidesIndividualOpinions } from "../constants/minContributors.js";
import { relevantQuestionLinkCondition } from "../constants/questionLinkRelevance.js";
import {
  MAX_WITHDRAWAL_REASON_LENGTH,
  isActiveQuestion,
  isQuestionShownToParticipants,
  toParticipantWithdrawal,
} from "../constants/questionStatuses.js";
import ChatThread from "../models/ChatThread.js";
import Like from "../models/Like.js";
import Problem from "../models/Problem.js";
import QuestionLink from "../models/QuestionLink.js";
import ReportExample from "../models/ReportExample.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Solution from "../models/Solution.js";
import Theme from "../models/Theme.js";
import { getDebateAnalysis } from "../services/debateAnalysisGenerator.js";
import {
  omitProblemReferences,
  selectVisibleQuestions,
} from "../services/minContributorsService.js";
import { loadOwnThreadIds, toPublicOpinion } from "../services/ownOpinions.js";
import {
  type DraftQuestionOperationResult,
  deleteDraftQuestionWithRelatedData,
} from "../services/questionDraftService.js";
import {
  type WithdrawalOnPublish,
  publishDraftQuestionWithWithdrawals,
} from "../services/questionPublicationService.js";
import { getVisualReport as getQuestionVisualReport } from "../services/questionVisualReportGenerator.js";
import { withdrawPublishedQuestion } from "../services/questionWithdrawalService.js";
import { generateDebateAnalysisTask } from "../workers/debateAnalysisGenerator.js";
import { generateDigestDraft } from "../workers/digestGenerator.js";
import { generatePolicyDraft } from "../workers/policyGenerator.js";
import { generateReportExample } from "../workers/reportGenerator.js";
import { generateVisualReport } from "../workers/visualReportGenerator.js";

// GET /api/themes/:themeId/questions/:questionId/details - 特定の質問の詳細を取得
export const getQuestionDetails = async (req: Request, res: Response) => {
  const { questionId, themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }

  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      return res.status(404).json({ message: "Question not found" });
    }

    const theme = await Theme.findById(question.themeId)
      .select("minContributors showWithdrawnQuestions")
      .lean();
    // 下書きの論点と、テーマが見せない設定の取り下げた論点（issue #272）は、存在しない論点と同じく扱う。
    // テーマが見せる設定の取り下げた論点は、読むだけのページのために返す
    if (theme === null || !isQuestionShownToParticipants(question, theme)) {
      return res.status(404).json({ message: "Question not found" });
    }

    // k が有効なテーマでは、k 人未満しか寄与していない論点を存在しないものとして扱う
    const hidesOpinions = theme !== null && hidesIndividualOpinions(theme);
    if (hidesOpinions) {
      const { visibleQuestions } = await selectVisibleQuestions([question]);
      if (visibleQuestions.length === 0) {
        return res.status(404).json({ message: "Question not found" });
      }
    }

    // Find links related to this question
    // 関連度が閾値以上の紐付けだけを、論点に関連する意見として扱う（issue #263）
    const links = await QuestionLink.find({
      questionId: questionId,
      ...relevantQuestionLinkCondition,
    });

    // Separate problem and solution links
    const problemLinks = links.filter(
      (link) => link.linkedItemType === "problem"
    );
    const solutionLinks = links.filter(
      (link) => link.linkedItemType === "solution"
    );

    // Extract IDs
    const problemIds = problemLinks.map((link) => link.linkedItemId);
    const solutionIds = solutionLinks.map((link) => link.linkedItemId);

    // Fetch related problems and solutions
    const relatedProblemsData = await Problem.find({
      _id: { $in: problemIds },
    }).lean();
    const relatedSolutionsData = await Solution.find({
      _id: { $in: solutionIds },
    }).lean();

    // リクエストした参加者自身の意見に isMine を付けるため、参加者のスレッドを集める（issue #177）
    const ownThreadIds = await loadOwnThreadIds(
      req.query.userId,
      question.themeId
    );

    // Combine with relevanceScore and sort by relevanceScore
    const relatedProblems = relatedProblemsData
      .map((problem) => {
        const link = problemLinks.find(
          (link) => link.linkedItemId.toString() === problem._id.toString()
        );
        return {
          ...toPublicOpinion(problem, ownThreadIds),
          relevanceScore: link?.relevanceScore || 0,
        };
      })
      .sort((a, b) => b.relevanceScore - a.relevanceScore);

    const relatedSolutions = relatedSolutionsData
      .map((solution) => {
        const link = solutionLinks.find(
          (link) => link.linkedItemId.toString() === solution._id.toString()
        );
        return {
          ...toPublicOpinion(solution, ownThreadIds),
          relevanceScore: link?.relevanceScore || 0,
        };
      })
      .sort((a, b) => b.relevanceScore - a.relevanceScore);

    const voteCount = await Like.countDocuments({
      targetId: questionId,
      targetType: "question",
    });

    const reportExample = await ReportExample.findOne({
      questionId: questionId,
    })
      .sort({ version: -1 })
      .lean();

    const visualReport = await getQuestionVisualReport(questionId);

    const debateData = await getDebateAnalysis(questionId);

    // 対話参加人数と対話数を計算
    // 1. この質問に関連するProblemとSolutionのsourceOriginIdを取得
    const allRelatedIds = [...problemIds, ...solutionIds];

    // 2. これらのIDに関連するChatThreadを取得（sourceTypeが'chat'のもの）
    const relatedChatThreadIds: string[] = [];

    // ProblemとSolutionからsourceOriginIdを取得
    const relatedProblemsWithSource = await Problem.find({
      _id: { $in: problemIds },
      sourceType: "chat",
    })
      .select("sourceOriginId")
      .lean();

    const relatedSolutionsWithSource = await Solution.find({
      _id: { $in: solutionIds },
      sourceType: "chat",
    })
      .select("sourceOriginId")
      .lean();

    relatedChatThreadIds.push(
      ...relatedProblemsWithSource.map((p) => String(p.sourceOriginId)),
      ...relatedSolutionsWithSource.map((s) => String(s.sourceOriginId))
    );

    // 3. 重複を除去
    const uniqueChatThreadIds = [
      ...new Set(relatedChatThreadIds.map((id) => id.toString())),
    ];

    // 4. 対話参加人数（ユニークユーザー数）を計算
    const participantCount =
      uniqueChatThreadIds.length > 0
        ? await ChatThread.distinct("userId", {
            _id: { $in: uniqueChatThreadIds },
          }).then((users) => users.length)
        : 0;

    // 5. 対話数（オピニオンの数）= 関連するProblemとSolutionの総数
    const dialogueCount = relatedProblems.length + relatedSolutions.length;

    const questionObject = question.toObject();
    res.status(200).json({
      question: {
        ...(hidesOpinions
          ? omitProblemReferences(questionObject)
          : questionObject),
        // 取り下げの記録は、参加者に見せてよい部分（理由・日時）だけを返す
        ...(questionObject.withdrawal
          ? { withdrawal: toParticipantWithdrawal(questionObject.withdrawal) }
          : {}),
        voteCount,
      },
      // k が有効なテーマでは、個々の課題文・解決策文を返さない（件数は dialogueCount で返す）
      relatedProblems: hidesOpinions ? [] : relatedProblems,
      relatedSolutions: hidesOpinions ? [] : relatedSolutions,
      debateData,
      reportExample,
      visualReport: visualReport ? visualReport.overallAnalysis : null,
      participantCount,
      dialogueCount,
    });
  } catch (error) {
    console.error("Error fetching details for question %s:", questionId, error);
    res.status(500).json({
      message: "Error fetching question details",
      error: (error as Error).message,
    });
  }
};

// POST /api/themes/:themeId/questions/:questionId/generate-policy - ポリシードラフト生成
export const triggerPolicyGeneration = async (req: Request, res: Response) => {
  const { questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }

  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      return res.status(404).json({ message: "Question not found" });
    }

    setTimeout(() => {
      generatePolicyDraft(questionId).catch((err) => {
        console.error(
          "[API Trigger] Error during background policy generation for %s:",
          questionId,
          err
        );
      });
    }, 0);

    console.log(
      `[API Trigger] Policy generation triggered for questionId: ${questionId}`
    );
    res.status(202).json({
      message: `Policy draft generation started for question ${questionId}`,
    });
  } catch (error) {
    console.error(
      "Error triggering policy generation for question %s:",
      questionId,
      error
    );
    res.status(500).json({
      message: "Error triggering policy generation",
      error: (error as Error).message,
    });
  }
};

// POST /api/themes/:themeId/questions/:questionId/generate-debate-analysis - 論点まとめ生成
export const triggerDebateAnalysisGeneration = async (
  req: Request,
  res: Response
) => {
  const { questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }

  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      return res.status(404).json({ message: "Question not found" });
    }

    setTimeout(() => {
      generateDebateAnalysisTask(questionId).catch((err) => {
        console.error(
          "[API Trigger] Error during background debate analysis generation for %s:",
          questionId,
          err
        );
      });
    }, 0);

    console.log(
      `[API Trigger] Debate analysis generation triggered for questionId: ${questionId}`
    );
    res.status(202).json({
      message: `Debate analysis generation started for question ${questionId}`,
    });
  } catch (error) {
    console.error(
      "Error triggering debate analysis generation for question %s:",
      questionId,
      error
    );
    res.status(500).json({
      message: "Error triggering debate analysis generation",
      error: (error as Error).message,
    });
  }
};

// POST /api/themes/:themeId/questions/:questionId/generate-digest - ダイジェストドラフト生成
export const triggerDigestGeneration = async (req: Request, res: Response) => {
  const { questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }

  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      return res.status(404).json({ message: "Question not found" });
    }

    setTimeout(() => {
      generateDigestDraft(questionId).catch((err) => {
        console.error(
          "[API Trigger] Error during background digest generation for %s:",
          questionId,
          err
        );
      });
    }, 0);

    console.log(
      `[API Trigger] Digest generation triggered for questionId: ${questionId}`
    );
    res.status(202).json({
      message: `Digest draft generation started for question ${questionId}`,
    });
  } catch (error) {
    console.error(
      "Error triggering digest generation for question %s:",
      questionId,
      error
    );
    res.status(500).json({
      message: "Error triggering digest generation",
      error: (error as Error).message,
    });
  }
};

// POST /api/themes/:themeId/questions/:questionId/generate-report - レポート例生成
export const triggerReportGeneration = async (req: Request, res: Response) => {
  const { questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }

  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      return res.status(404).json({ message: "Question not found" });
    }

    setTimeout(() => {
      generateReportExample(questionId).catch((err) => {
        console.error(
          "[API Trigger] Error during background report generation for %s:",
          questionId,
          err
        );
      });
    }, 0);

    console.log(
      `[API Trigger] Report generation triggered for questionId: ${questionId}`
    );
    res.status(202).json({
      message: `Report example generation started for question ${questionId}`,
    });
  } catch (error) {
    console.error(
      "Error triggering report generation for question %s:",
      questionId,
      error
    );
    res.status(500).json({
      message: "Error triggering report generation",
      error: (error as Error).message,
    });
  }
};

// POST /api/themes/:themeId/questions/:questionId/generate-visual-report - ビジュアルレポートドラフト生成
export const triggerVisualReportGeneration = async (
  req: Request,
  res: Response
) => {
  const { questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }

  try {
    const question = await SharpQuestion.findById(questionId);
    if (!question) {
      return res.status(404).json({ message: "Question not found" });
    }

    setTimeout(() => {
      generateVisualReport(questionId).catch((err) => {
        console.error(
          "[API Trigger] Error during background visual report generation for %s:",
          questionId,
          err
        );
      });
    }, 0);

    console.log(
      `[API Trigger] Visual report generation triggered for questionId: ${questionId}`
    );
    res.status(202).json({
      message: `Visual report generation started for question ${questionId}`,
    });
  } catch (error) {
    console.error(
      "Error triggering visual report generation for question %s:",
      questionId,
      error
    );
    res.status(500).json({
      message: "Error triggering visual report generation",
      error: (error as Error).message,
    });
  }
};

// GET /api/themes/:themeId/questions/:questionId/visual-report - ビジュアルレポート取得
export const getVisualReport = async (req: Request, res: Response) => {
  const { questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }

  try {
    const visualReport = await getQuestionVisualReport(questionId);

    if (!visualReport) {
      return res.status(404).json({ message: "Visual report not found" });
    }

    res.status(200).json(visualReport);
  } catch (error) {
    console.error(
      "Error getting visual report for question %s:",
      questionId,
      error
    );
    res.status(500).json({
      message: "Error getting visual report",
      error: (error as Error).message,
    });
  }
};

// GET /api/themes/:themeId/questions - 特定テーマの質問を取得
export const getQuestionsByTheme = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    const allQuestions = await SharpQuestion.find({ themeId }).sort({
      createdAt: -1,
    });
    // 下書きの論点（issue #272）は、公開するかを判断する管理者にだけ返す
    const questions =
      req.user?.role === "admin"
        ? allQuestions
        : allQuestions.filter(isActiveQuestion);

    // k が有効なテーマでは、k 人以上が寄与した論点だけを返し、
    // 課題 ID を持つフィールド（クラスタリング結果など）も返さない（issue #146）
    const theme = await Theme.findById(themeId)
      .select("minContributors")
      .lean();
    if (theme === null || !hidesIndividualOpinions(theme)) {
      return res.status(200).json(questions);
    }
    const { visibleQuestions } = await selectVisibleQuestions(questions);
    return res
      .status(200)
      .json(
        visibleQuestions.map((question) =>
          omitProblemReferences(question.toObject())
        )
      );
  } catch (error) {
    console.error("Error fetching questions for theme %s:", themeId, error);
    res.status(500).json({
      message: "Error fetching theme questions",
      error: (error as Error).message,
    });
  }
};

/**
 * GET /api/themes/:themeId/questions/like-counts - 重要論点ごとの「気になる」の数を返す（管理者用、issue #178）
 *
 * 目的: 管理者が、テーマのどの重要論点に「気になる」が集まったかを把握できるようにする。
 * 内容: { likeCounts: { [questionId]: 件数 } } を返す。「気になる」が付いていない論点は 0 とする。
 * 注意: 最小寄与人数 k が有効なテーマでは、k を満たさず非表示の論点を含めない（issue #146）。
 *       論点の一覧（getQuestionsByTheme）と同じく、管理者にも非表示の論点の存在を知らせないため。
 */
export const getQuestionLikeCounts = async (req: Request, res: Response) => {
  const { themeId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }

  try {
    const questions = await SharpQuestion.find({ themeId })
      .select("_id themeId")
      .lean();
    const { visibleQuestions } = await selectVisibleQuestions(questions);
    const visibleQuestionIds = visibleQuestions.map((question) => question._id);

    // 論点ごとの件数を1回の集計で数える（論点ごとに countDocuments を呼ばない）
    const likeAggregation: { _id: unknown; count: number }[] =
      await Like.aggregate([
        {
          $match: {
            targetType: "question",
            targetId: { $in: visibleQuestionIds },
          },
        },
        { $group: { _id: "$targetId", count: { $sum: 1 } } },
      ]);
    const countByQuestionId = new Map(
      likeAggregation.map((row) => [String(row._id), row.count])
    );

    const likeCounts = Object.fromEntries(
      visibleQuestionIds.map((questionId) => [
        String(questionId),
        countByQuestionId.get(String(questionId)) ?? 0,
      ])
    );
    return res.status(200).json({ likeCounts });
  } catch (error) {
    console.error(
      "Error fetching question like counts for theme %s:",
      themeId,
      error
    );
    return res.status(500).json({
      message: "Error fetching question like counts",
      error: (error as Error).message,
    });
  }
};

/**
 * 下書きの論点への操作の結果を、HTTP の応答に変える（issue #272）
 *
 * @param action - ログと応答の文言に使う操作名（publish / delete）
 */
const respondToDraftOperation = (
  res: Response,
  result: DraftQuestionOperationResult,
  action: "publish" | "delete"
) => {
  switch (result) {
    case "done":
      return res.status(200).json({
        message:
          action === "publish"
            ? "Question published successfully"
            : "Question deleted successfully",
      });
    case "notFound":
      return res.status(404).json({ message: "Question not found" });
    case "notDraft":
      // 公開済みの論点は参加者が見た・会話した可能性があるため、公開し直しも削除もさせない
      return res.status(409).json({
        message:
          action === "publish"
            ? "この重要論点はすでに公開されています。"
            : "公開済みの重要論点は削除できません。",
      });
    case "beingDeleted":
      // 一部のデータを消した論点を参加者に見せないため、削除の途中の論点は公開させない
      return res.status(409).json({
        message: "この重要論点は削除の途中です。削除をやり直してください。",
      });
    default: {
      const exhaustive: never = result;
      return exhaustive;
    }
  }
};

/**
 * 下書きの論点を操作する管理者用 API のハンドラーを作る（issue #272）
 *
 * 注意: テーマ ID・論点 ID の形式を検証してから操作する。URL のテーマに属さない論点は 404 を返す。
 */
const handleDraftOperation =
  (
    action: "publish" | "delete",
    operate: (
      themeId: string,
      questionId: string
    ) => Promise<DraftQuestionOperationResult>
  ) =>
  async (req: Request, res: Response) => {
    const { themeId, questionId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(themeId)) {
      return res.status(400).json({ message: "Invalid theme ID format" });
    }
    if (!mongoose.Types.ObjectId.isValid(questionId)) {
      return res.status(400).json({ message: "Invalid question ID format" });
    }

    try {
      return respondToDraftOperation(
        res,
        await operate(themeId, questionId),
        action
      );
    } catch (error) {
      console.error(
        "Error during %s of question %s of theme %s:",
        action,
        questionId,
        themeId,
        error
      );
      return res.status(500).json({
        message: `Error during ${action} of question`,
        error: (error as Error).message,
      });
    }
  };

/**
 * 取り下げの理由を、前後の空白を除いて検証する
 *
 * @returns 1〜MAX_WITHDRAWAL_REASON_LENGTH 文字なら理由、そうでなければ null
 */
const parseWithdrawalReason = (rawReason: unknown): string | null => {
  const reason = typeof rawReason === "string" ? rawReason.trim() : "";
  return reason.length === 0 || reason.length > MAX_WITHDRAWAL_REASON_LENGTH
    ? null
    : reason;
};

/** 取り下げの理由が不正なときの応答の文言 */
const INVALID_WITHDRAWAL_REASON_MESSAGE = `取り下げの理由を1〜${MAX_WITHDRAWAL_REASON_LENGTH}文字で入力してください。`;

/**
 * 公開と同時に取り下げる論点の ID の一覧を検証する（issue #293）
 *
 * @returns 指定が無ければ空の配列、重複のない ObjectId 形式の文字列の配列なら その配列、それ以外は null
 */
const parseWithdrawQuestionIds = (rawIds: unknown): string[] | null => {
  if (rawIds === undefined) {
    return [];
  }
  if (!Array.isArray(rawIds)) {
    return null;
  }
  const ids = rawIds.filter(
    (id): id is string =>
      typeof id === "string" && mongoose.Types.ObjectId.isValid(id)
  );
  return ids.length === rawIds.length && new Set(ids).size === ids.length
    ? ids
    : null;
};

/**
 * POST /api/themes/:themeId/questions/:questionId/publish - 下書きの重要論点を公開する（管理者用、issue #272）
 *
 * 目的: 生成した論点を管理者が確認してから、参加者に見せられるようにする。
 *       論点を作り直したときは、古い公開中の論点を同じ操作でまとめて取り下げられる（issue #293）。
 * 入力: ボディの withdrawQuestionIds（任意。取り下げる公開中の論点の ID の配列）と
 *       withdrawalReason（withdrawQuestionIds が1件以上なら必須。前後の空白を除いて1〜MAX_WITHDRAWAL_REASON_LENGTH 文字）
 * 応答: 200 公開した（failedWithdrawalQuestionIds に取り下げに失敗した論点）/
 *       400 入力が不正、または取り下げる論点に URL のテーマの公開中の論点でないものがある（何も変えない）/
 *       404 URL のテーマに属する論点がない / 409 公開済み・削除の途中
 * 注意: 公開すると削除できなくなる。公開を先に行い、その後で取り下げる（questionPublicationService.ts）。
 */
export const publishQuestion = async (req: Request, res: Response) => {
  const { themeId, questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }
  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }
  const withdrawQuestionIds = parseWithdrawQuestionIds(
    req.body?.withdrawQuestionIds
  );
  if (!withdrawQuestionIds) {
    return res.status(400).json({
      message: "取り下げる重要論点の指定が正しくありません。",
    });
  }

  let withdrawal: WithdrawalOnPublish | null = null;
  if (withdrawQuestionIds.length > 0) {
    const reason = parseWithdrawalReason(req.body?.withdrawalReason);
    if (!reason) {
      return res
        .status(400)
        .json({ message: INVALID_WITHDRAWAL_REASON_MESSAGE });
    }
    // protect・admin を通った後のため、管理者の ID は必ずある
    const adminId = req.user?.id;
    if (!adminId) {
      return res.status(401).json({ message: "Not authorized" });
    }
    withdrawal = {
      questionIds: withdrawQuestionIds,
      reason,
      withdrawnBy: new mongoose.Types.ObjectId(String(adminId)),
    };
  }

  try {
    const result = await publishDraftQuestionWithWithdrawals(
      themeId,
      questionId,
      withdrawal
    );
    switch (result.kind) {
      case "invalidWithdrawalTargets":
        return res.status(400).json({
          message:
            "取り下げる重要論点に、このテーマの公開中の論点ではないものが含まれています。一覧を読み直してください。",
        });
      case "publishRejected":
        return respondToDraftOperation(res, result.reason, "publish");
      case "done":
        return res.status(200).json({
          message: "Question published successfully",
          failedWithdrawalQuestionIds: result.failedWithdrawalQuestionIds,
        });
      default: {
        const exhaustive: never = result;
        return exhaustive;
      }
    }
  } catch (error) {
    console.error(
      "Error during publish of question %s of theme %s:",
      questionId,
      themeId,
      error
    );
    return res.status(500).json({
      message: "Error during publish of question",
      error: (error as Error).message,
    });
  }
};

/**
 * DELETE /api/themes/:themeId/questions/:questionId - 下書きの重要論点を削除する（管理者用、issue #272）
 *
 * 目的: 公開前の論点を、管理者が自由に整理できるようにする。
 * 内容: 論点と、論点にひもづくレポート類・「気になる」を物理削除する（deleteDraftQuestionWithRelatedData）。
 * 注意: 公開済みの論点（状態を持たない既存の論点を含む）は、参加者が見た可能性があるため 409 を返す。
 *       元に戻せない。確認ダイアログは管理画面で表示する。
 */
export const deleteQuestion = handleDraftOperation(
  "delete",
  deleteDraftQuestionWithRelatedData
);

/**
 * POST /api/themes/:themeId/questions/:questionId/withdraw - 公開中の重要論点を取り下げる（管理者用、issue #272）
 *
 * 目的: 公開後の論点は削除させず、理由を書いて取り下げさせる。取り下げの記録（理由・日時・管理者）を残す。
 * 入力: ボディの reason（必須。前後の空白を除いて1〜MAX_WITHDRAWAL_REASON_LENGTH 文字）
 * 応答: 200 取り下げた / 400 入力が不正 / 404 URL のテーマに属する論点がない /
 *       409 下書き（削除で整理する）またはすでに取り下げ済み
 */
export const withdrawQuestion = async (req: Request, res: Response) => {
  const { themeId, questionId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(themeId)) {
    return res.status(400).json({ message: "Invalid theme ID format" });
  }
  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: "Invalid question ID format" });
  }
  const reason = parseWithdrawalReason(req.body?.reason);
  if (!reason) {
    return res.status(400).json({ message: INVALID_WITHDRAWAL_REASON_MESSAGE });
  }
  // protect・admin を通った後のため、管理者の ID は必ずある
  const adminId = req.user?.id;
  if (!adminId) {
    return res.status(401).json({ message: "Not authorized" });
  }

  try {
    const result = await withdrawPublishedQuestion(
      themeId,
      questionId,
      reason,
      new mongoose.Types.ObjectId(String(adminId))
    );
    switch (result) {
      case "done":
        return res
          .status(200)
          .json({ message: "Question withdrawn successfully" });
      case "notFound":
        return res.status(404).json({ message: "Question not found" });
      case "draft":
        return res.status(409).json({
          message:
            "下書きの重要論点は取り下げられません。不要な下書きは削除してください。",
        });
      case "alreadyWithdrawn":
        return res
          .status(409)
          .json({ message: "この重要論点はすでに取り下げられています。" });
      default: {
        const exhaustive: never = result;
        return exhaustive;
      }
    }
  } catch (error) {
    console.error(
      "Error during withdrawal of question %s of theme %s:",
      questionId,
      themeId,
      error
    );
    return res.status(500).json({
      message: "Error during withdrawal of question",
      error: (error as Error).message,
    });
  }
};
