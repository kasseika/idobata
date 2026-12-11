/**
 * 重要論点の削除 API のテスト（issue #272）
 *
 * 目的: 管理者が重要論点を1つ削除したとき、論点と、論点にひもづくレポート類・「気になる」が
 *       一緒に削除され、参加者画面・レポート類に論点が出なくなることを検証する。
 *       あわせて、管理者でなければ削除できないこと、別のテーマの論点は削除しないことを確かめる。
 * 対象: DELETE /api/themes/:themeId/questions/:questionId
 * 前提: 実際の Express ルーター（themeQuestionRoutes）を server.ts と同じパスにマウントする。
 *       Mongoose モデル・JWT の検証はモックし、各コレクションへの削除の呼び出しを検査する。
 *       論点にひもづくチャットスレッド（参加者の会話）は、そこから抽出された課題・解決策の
 *       出どころであるため削除しない。
 */
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

const fixtures = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  otherThemeId: "650000000000000000000002",
  questionId: "650000000000000000000011",
  adminToken: "admin-token-of-hr-manager",
  adminUserId: "650000000000000000000100",
}));

/**
 * Mongoose のクエリを模したオブジェクトを返す。
 * そのまま await しても、select().lean() を連鎖させても、同じ値が得られる。
 */
const queryResolvingTo = vi.hoisted(() => (value: unknown) => {
  const query = {
    select: () => query,
    lean: () => query,
    // biome-ignore lint/suspicious/noThenProperty: Mongoose のクエリは thenable なので再現する
    then: (resolve: (value: unknown) => unknown) => resolve(value),
  };
  return query;
});

/** deleteMany を持つモデルのモックを作る */
const deletableModelMock = vi.hoisted(() => () => ({
  deleteMany: vi.fn().mockResolvedValue({ deletedCount: 1 }),
}));

vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    // テーマ ID と論点 ID の両方が一致したときだけ論点を返す
    findOne: vi.fn((condition: { _id: string; themeId: string }) =>
      queryResolvingTo(
        condition._id === fixtures.questionId &&
          condition.themeId === fixtures.themeId
          ? {
              _id: fixtures.questionId,
              themeId: fixtures.themeId,
              questionText: "在宅勤務と出社をどう両立させればよいだろうか？",
            }
          : null
      )
    ),
    deleteOne: vi.fn().mockResolvedValue({ deletedCount: 1 }),
  },
}));
vi.mock("../models/QuestionLink.js", () => ({ default: deletableModelMock() }));
vi.mock("../models/ReportExample.js", () => ({
  default: deletableModelMock(),
}));
vi.mock("../models/DebateAnalysis.js", () => ({
  default: deletableModelMock(),
}));
vi.mock("../models/DigestDraft.js", () => ({ default: deletableModelMock() }));
vi.mock("../models/PolicyDraft.js", () => ({ default: deletableModelMock() }));
vi.mock("../models/QuestionVisualReport.js", () => ({
  default: deletableModelMock(),
}));
vi.mock("../models/Like.js", () => ({ default: deletableModelMock() }));
vi.mock("../models/ChatThread.js", () => ({ default: deletableModelMock() }));

vi.mock("../services/auth/authService.js", () => ({
  default: {
    verifyToken: vi.fn((token: string) => {
      if (token === fixtures.adminToken) return { id: fixtures.adminUserId };
      throw new Error("トークンが無効です");
    }),
  },
}));
vi.mock("../models/AdminUser.js", () => ({
  default: {
    findById: vi.fn(async () => ({
      _id: fixtures.adminUserId,
      email: "admin@example.com",
      role: "admin",
    })),
  },
}));

import ChatThread from "../models/ChatThread.js";
import DebateAnalysis from "../models/DebateAnalysis.js";
import DigestDraft from "../models/DigestDraft.js";
import Like from "../models/Like.js";
import PolicyDraft from "../models/PolicyDraft.js";
import QuestionLink from "../models/QuestionLink.js";
import QuestionVisualReport from "../models/QuestionVisualReport.js";
import ReportExample from "../models/ReportExample.js";
import SharpQuestion from "../models/SharpQuestion.js";
import themeQuestionRoutes from "../routes/themeQuestionRoutes.js";

const app = express();
app.use("/api/themes/:themeId/questions", themeQuestionRoutes);

/** 論点を削除する API のパスを返す */
const deletePath = (themeId: string, questionId: string) =>
  `/api/themes/${themeId}/questions/${questionId}`;

describe("DELETE /api/themes/:themeId/questions/:questionId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("管理者が削除すると、論点と、論点にひもづくレポート類・「気になる」が削除される", async () => {
    const response = await request(app)
      .delete(deletePath(fixtures.themeId, fixtures.questionId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(200);
    // 論点にひもづくデータ
    const byQuestion = { questionId: fixtures.questionId };
    expect(QuestionLink.deleteMany).toHaveBeenCalledWith(byQuestion);
    expect(ReportExample.deleteMany).toHaveBeenCalledWith(byQuestion);
    expect(DebateAnalysis.deleteMany).toHaveBeenCalledWith(byQuestion);
    expect(DigestDraft.deleteMany).toHaveBeenCalledWith(byQuestion);
    expect(PolicyDraft.deleteMany).toHaveBeenCalledWith(byQuestion);
    expect(QuestionVisualReport.deleteMany).toHaveBeenCalledWith(byQuestion);
    // 論点への「気になる」だけを消し、課題・解決策への「気になる」は消さない
    expect(Like.deleteMany).toHaveBeenCalledWith({
      targetType: "question",
      targetId: fixtures.questionId,
    });
    // 論点本体
    expect(SharpQuestion.deleteOne).toHaveBeenCalledWith({
      _id: fixtures.questionId,
    });
  });

  test("論点にひもづくチャットスレッド（参加者の会話）は削除しない", async () => {
    await request(app)
      .delete(deletePath(fixtures.themeId, fixtures.questionId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(ChatThread.deleteMany).not.toHaveBeenCalled();
  });

  test("ログインしていない利用者には 401 を返し、何も削除しない", async () => {
    const response = await request(app).delete(
      deletePath(fixtures.themeId, fixtures.questionId)
    );

    expect(response.status).toBe(401);
    expect(SharpQuestion.deleteOne).not.toHaveBeenCalled();
    expect(QuestionLink.deleteMany).not.toHaveBeenCalled();
  });

  test("URL のテーマに属さない論点は 404 を返し、何も削除しない", async () => {
    const response = await request(app)
      .delete(deletePath(fixtures.otherThemeId, fixtures.questionId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(404);
    expect(SharpQuestion.deleteOne).not.toHaveBeenCalled();
    expect(Like.deleteMany).not.toHaveBeenCalled();
  });

  test("関連データの削除に失敗したら 500 を返し、論点本体は残す（再実行で削除しきれるようにする）", async () => {
    vi.mocked(PolicyDraft.deleteMany).mockRejectedValueOnce(
      new Error("MongoDB への接続が切れました")
    );

    const response = await request(app)
      .delete(deletePath(fixtures.themeId, fixtures.questionId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(500);
    expect(SharpQuestion.deleteOne).not.toHaveBeenCalled();
  });

  test.each([
    ["テーマ ID", "not-an-object-id", fixtures.questionId],
    ["論点 ID", fixtures.themeId, "not-an-object-id"],
  ])("%s の形式が不正なら 400 を返す", async (_label, themeId, questionId) => {
    const response = await request(app)
      .delete(deletePath(themeId, questionId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(400);
    expect(SharpQuestion.deleteOne).not.toHaveBeenCalled();
  });
});
