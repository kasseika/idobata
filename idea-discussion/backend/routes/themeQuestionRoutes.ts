import express from "express";
import {
  deleteQuestion,
  getQuestionDetails,
  getQuestionLikeCounts,
  getQuestionsByTheme,
  getVisualReport,
  publishQuestion,
  triggerDebateAnalysisGeneration,
  triggerDigestGeneration,
  triggerPolicyGeneration,
  triggerReportGeneration,
  triggerVisualReportGeneration,
  withdrawQuestion,
} from "../controllers/questionController.js";
import {
  admin,
  optionalProtect,
  protect,
} from "../middleware/authMiddleware.js";
import {
  hideOutputsOfHiddenQuestion,
  rejectGenerationForHiddenQuestion,
} from "../middleware/minContributorsGuard.js";
import {
  hideOutputsOfQuestionNotShownToParticipants,
  rejectGenerationForInactiveQuestion,
} from "../middleware/questionStatusGuard.js";
import { rateLimiters } from "../middleware/rateLimiters.js";
import {
  hideUnpublishedTheme,
  requireQuestionInTheme,
} from "../middleware/themeVisibilityGuard.js";

const router = express.Router({ mergeParams: true });

// 参加者に見せていないテーマ（draft・archived）の論点は、非管理者に返さない（issue #151）
router.get("/", optionalProtect, hideUnpublishedTheme, getQuestionsByTheme);

// 論点ごとの「気になる」の数は、管理者だけが取得できる（issue #178）
router.get("/like-counts", protect, admin, getQuestionLikeCounts);

// 下書きの論点の公開・削除は管理者だけに許可する（issue #272）。
// 公開済みの論点は参加者が見た可能性があるため、削除できない（409）
// 公開と同時に古い公開中の論点を取り下げられる（issue #293）。未認証のリクエストでボディを読まないよう、パーサーより先に認可する
router.post(
  "/:questionId/publish",
  protect,
  admin,
  express.json(),
  publishQuestion
);
router.delete("/:questionId", protect, admin, deleteQuestion);

// 公開中の論点は、管理者が理由を書いて取り下げる（issue #272）。論点と記録は残す。
// 未認証のリクエストでボディを読まないよう、パーサーより先に認可する
router.post(
  "/:questionId/withdraw",
  protect,
  admin,
  express.json(),
  withdrawQuestion
);

// 論点を個別に返す API では、URL のテーマに属さない論点も返さない（issue #151）
router.get(
  "/:questionId/details",
  optionalProtect,
  hideUnpublishedTheme,
  requireQuestionInTheme,
  getQuestionDetails
);

// 生成系は LLM の費用がかかり、結果が公開されるため管理者だけに許可する。
// 最小寄与人数 k が有効なテーマで k 未満の論点と、下書き・取り下げた論点では、生成させない（issue #146, #272）。
// 未認証のリクエストでボディを読まないよう、パーサーより先に認可する
router.post(
  "/:questionId/generate-policy",
  protect,
  admin,
  rejectGenerationForHiddenQuestion,
  rejectGenerationForInactiveQuestion,
  rateLimiters.generation,
  express.json(),
  triggerPolicyGeneration
);

router.post(
  "/:questionId/generate-digest",
  protect,
  admin,
  rejectGenerationForHiddenQuestion,
  rejectGenerationForInactiveQuestion,
  rateLimiters.generation,
  express.json(),
  triggerDigestGeneration
);

router.post(
  "/:questionId/generate-visual-report",
  protect,
  admin,
  rejectGenerationForHiddenQuestion,
  rejectGenerationForInactiveQuestion,
  rateLimiters.generation,
  express.json(),
  triggerVisualReportGeneration
);
router.post(
  "/:questionId/generate-report",
  protect,
  admin,
  rejectGenerationForHiddenQuestion,
  rejectGenerationForInactiveQuestion,
  rateLimiters.generation,
  express.json(),
  triggerReportGeneration
);
router.post(
  "/:questionId/generate-debate-analysis",
  protect,
  admin,
  rejectGenerationForHiddenQuestion,
  rejectGenerationForInactiveQuestion,
  rateLimiters.generation,
  express.json(),
  triggerDebateAnalysisGeneration
);

// 最小寄与人数 k が有効なテーマで k 未満の論点の生成物は、公開の取得 API でも返さない（issue #146）。
// 下書きの論点と、テーマが見せない設定の取り下げた論点の生成物も返さない（issue #272）
router.get(
  "/:questionId/visual-report",
  optionalProtect,
  hideUnpublishedTheme,
  requireQuestionInTheme,
  hideOutputsOfQuestionNotShownToParticipants,
  hideOutputsOfHiddenQuestion,
  getVisualReport
);

export default router;
