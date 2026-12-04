/**
 * テーマの新規作成と、テーマ設定の下書きを作るルート（issue #201, #241）
 *
 * 目的: /api/themes 以下に、管理画面のテーマの作成と編集で使う API を置く。
 *       - POST /api/themes/untitled: 仮のタイトルで draft のテーマを作る
 *       - POST /api/themes/:themeId/draft: テーマの情報からタイトル・説明・タグの下書きを作って返す
 * 注意: どちらも管理者（admin）だけに許可する。未認証のリクエストでボディを読まないよう、パーサーより先に認可する。
 */
import express from "express";
import {
  createThemeDraft,
  createUntitledTheme,
} from "../controllers/themeDraftController.js";
import { admin, protect } from "../middleware/authMiddleware.js";

const router = express.Router();

const jsonParser = express.json();

router.post("/untitled", protect, admin, createUntitledTheme);
router.post("/:themeId/draft", protect, admin, jsonParser, createThemeDraft);

export default router;
