/**
 * 重要論点の散布図の記録モデル（issue #301）
 *
 * 目的: クラスタリング方式で重要論点を作ったときの、意見ごとの2次元の座標とクラスタ、
 *       クラスタごとに作った論点を記録し、管理画面で広聴AIのような散布図を描けるようにする。
 * 仕様: クラスタリング1回（論点を1件以上保存できたもの）ごとに1件を作る。上書きはしない。
 *       座標は python-service がクラスタ分けに使った UMAP の座標で、図のまとまりと論点のまとまりが一致する。
 * 注意: 意見の文は保存しない（表示のときに Problem から読む）。problemIds を持つため、
 *       最小寄与人数 k が有効なテーマでは、ID と文を管理者にも返さないこと（issue #146）。
 *       テーマの削除で一緒に消す（services/themeDeletionService.ts）。
 */

import mongoose from "mongoose";
import type { IQuestionClusterMap } from "../types/index.js";

const questionClusterMapSchema = new mongoose.Schema<IQuestionClusterMap>(
  {
    themeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Theme",
      required: true,
    },
    // クラスタ分けに使った埋め込みモデルと乱数の種（同じ条件で再現できるようにする）
    embeddingModel: { type: String, required: true },
    seed: { type: Number, required: true },
    threshold: {
      kind: { type: String, enum: ["writers", "opinions"], required: true },
      min: { type: Number, required: true },
    },
    points: [
      {
        _id: false,
        problemId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Problem",
          required: true,
        },
        x: { type: Number, required: true },
        y: { type: Number, required: true },
        label: { type: Number, required: true },
      },
    ],
    clusters: [
      {
        _id: false,
        label: { type: Number, required: true },
        problemCount: { type: Number, required: true },
        writerCount: { type: Number, required: true },
        questionId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "SharpQuestion",
          default: null,
        },
      },
    ],
  },
  { timestamps: true }
); // createdAt, updatedAt を自動追加

// テーマの最新の記録を探すクエリ（themeId で絞り、作成日時の降順）に使う
questionClusterMapSchema.index({ themeId: 1, createdAt: -1 });

const QuestionClusterMap = mongoose.model<IQuestionClusterMap>(
  "QuestionClusterMap",
  questionClusterMapSchema
);

export default QuestionClusterMap;
