/**
 * 重要論点の状態（下書き・公開中・取り下げ）によるアクセス制御（issue #272）
 *
 * 目的: 下書き・取り下げた論点では、レポート類（論点まとめ・イラストまとめ・市民意見レポート等）を生成させない。
 *       - 下書き: 削除できるため、生成中に削除されると生成物だけが残る（issue #276）。
 *         また、公開前の論点の内容が生成物を通じて参加者に見えることを防ぐ
 *       - 取り下げ: 取り下げた論点はレポート類の対象から外す。取り下げる前の生成物は記録として残す
 * 注意: 状態を持たない既存の論点は公開中として扱う（constants/questionStatuses.ts）。
 *       論点が見つからない場合は判定せずに次へ進め、後続の処理（404 等）に任せる。
 */
import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { isActiveQuestion } from "../constants/questionStatuses.js";
import SharpQuestion from "../models/SharpQuestion.js";

/**
 * ルートパラメータ :questionId の論点が下書き・取り下げなら、レポート類の生成を 409 で断る
 */
export const rejectGenerationForInactiveQuestion = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const { questionId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    next();
    return;
  }
  try {
    const question = await SharpQuestion.findById(questionId)
      .select("status")
      .lean();
    if (question !== null && !isActiveQuestion(question)) {
      res.status(409).json({
        message:
          question.status === "withdrawn"
            ? "取り下げた重要論点では、レポート等を生成できません。"
            : "下書きの重要論点では、レポート等を生成できません。公開してから生成してください。",
      });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
};
