/**
 * システム設定ルート
 *
 * 目的: OpenRouter APIキーなどのシステム設定を管理するエンドポイントを定義する。
 * 注意: 設定の取得・更新・削除は admin 権限が必要。
 *       利用上限の状態（credit-status）は、AI の処理を実行する editor もバナーで見られるよう、ログインしていれば取得できる。
 */

import express from "express";
import {
  deleteOpenrouterApiKey,
  getCreditStatus,
  getSystemConfig,
  updateSystemConfig,
} from "../controllers/systemConfigController.js";
import { admin, protect } from "../middleware/authMiddleware.js";

const router = express.Router();

// 認証・認可後にボディパースを実行することで、未認証リクエストに対して不要な処理を行わない
router.get("/", protect, admin, getSystemConfig);

// OpenRouter の APIキーが利用上限に達しているか（管理画面のバナー表示用）
// 返すのは上限に達しているかの真偽値だけのため、admin に限らずログイン中のユーザーに返す
router.get("/credit-status", protect, getCreditStatus);

router.put("/", protect, admin, express.json(), updateSystemConfig);

router.delete("/", protect, admin, deleteOpenrouterApiKey);

export default router;
