/**
 * ThemeDocumentChangeLog モデル（issue #200）
 *
 * 目的: 意見募集中（active）のテーマで参考資料を追加・編集・削除したときの変更履歴を記録する。
 *       募集の途中でAIの前提が黙って変わることを防ぐため、変更理由・変更前後のテキスト・変更者を残す。
 * 注意: PipelineConfigChangeLog と同じく監査ログであり、削除・更新は原則禁止。
 *       テーマを削除しても、このログは削除しない。
 */

import mongoose from "mongoose";
import type { IThemeDocumentChangeLog } from "../types/index.js";

const themeDocumentChangeLogSchema =
  new mongoose.Schema<IThemeDocumentChangeLog>(
    {
      themeId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Theme",
        required: true,
      },
      documentId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "ThemeDocument",
        required: true,
      },
      action: {
        type: String,
        enum: ["add", "update", "delete"],
        required: true,
      },
      fileName: { type: String, required: true },
      // add のときは無し、update / delete のときは変更前のテキスト
      previousText: { type: String },
      // delete のときは無し、add / update のときは変更後のテキスト
      newText: { type: String },
      reason: { type: String, required: true },
      changedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "AdminUser",
      },
      changedAt: { type: Date, default: Date.now },
    },
    { timestamps: true }
  );

// themeId + changedAt の複合インデックス（テーマごとの履歴を時系列で読むため）
themeDocumentChangeLogSchema.index({ themeId: 1, changedAt: 1 });

const ThemeDocumentChangeLog = mongoose.model<IThemeDocumentChangeLog>(
  "ThemeDocumentChangeLog",
  themeDocumentChangeLogSchema
);

export default ThemeDocumentChangeLog;
