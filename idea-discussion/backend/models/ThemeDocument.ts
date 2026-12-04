/**
 * ThemeDocument モデル（issue #200）
 *
 * 目的: 管理者がテーマに添付した参考資料のテキストを保持する。
 *       チャットAIは、このテキストの全文を前提知識として参照する。
 * 注意: 原本ファイルは保存しない（機密ファイルを抱えるリスクと、ファイル配信の設計を避けるため）。
 *       text は抽出結果、または管理者が編集した結果である。
 */

import mongoose from "mongoose";
import { THEME_DOCUMENT_FILE_TYPES } from "../constants/themeDocuments.js";
import type { IThemeDocument } from "../types/index.js";

const themeDocumentSchema = new mongoose.Schema<IThemeDocument>(
  {
    themeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Theme",
      required: true,
      index: true,
    },
    fileName: { type: String, required: true },
    fileType: {
      type: String,
      enum: THEME_DOCUMENT_FILE_TYPES,
      required: true,
    },
    text: { type: String, required: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdminUser",
    },
  },
  { timestamps: true }
);

const ThemeDocument = mongoose.model<IThemeDocument>(
  "ThemeDocument",
  themeDocumentSchema
);

export default ThemeDocument;
