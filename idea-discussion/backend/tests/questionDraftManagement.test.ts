/**
 * 下書きの重要論点の公開・削除 API と、下書きでの生成の制限のテスト（issue #272）
 *
 * 目的: 生成した論点を管理者が確認してから公開する流れを検証する。
 *       - 下書きの論点は公開でき、公開すると参加者に見える状態（published）になる
 *       - 下書きの論点は、ひもづくレポート類・「気になる」とともに物理削除できる
 *       - 公開済みの論点（状態を持たない既存の論点を含む）は、参加者が見た可能性があるため削除できない
 *       - 下書きの論点では、レポート類（論点まとめ・イラストまとめ・市民意見レポート等）を生成できない
 *       - 管理者でなければ操作できず、URL のテーマに属さない論点は操作できない
 *       - 削除の途中で公開の操作が届いても、公開した論点のデータを消さない（公開と削除は同時に成り立たない）
 *       - 公開中の論点は、理由を書いて取り下げられる。取り下げた論点は記録（理由・日時・管理者）とともに残り、
 *         レポート類を生成できない
 *       POST /api/themes/:themeId/questions/:questionId/withdraw
 *       - 下書きを公開するときに、古い公開中の論点をまとめて取り下げられる（issue #293）。
 *         取り下げる論点に1つでも不正なものがあれば何も変えず、公開を先に行ってから取り下げる
 * 対象: POST /api/themes/:themeId/questions/:questionId/publish
 *       DELETE /api/themes/:themeId/questions/:questionId
 *       POST /api/themes/:themeId/questions/:questionId/generate-*
 * 前提: 実際の Express ルーター（themeQuestionRoutes）を server.ts と同じパスにマウントする。
 *       重要論点のモデルは、メモリ上の論点を検索・更新・削除する簡易版に置き換える。
 *       ほかの Mongoose モデル・JWT の検証はモックする。
 *       レポート類の生成を始めるコントローラーはモックし、到達したかどうかだけを見る。
 *       論点にひもづくチャットスレッド（参加者の会話）は、そこから抽出された課題・解決策の
 *       出どころであるため削除しない。
 */
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const fixtures = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  otherThemeId: "650000000000000000000002",
  draftQuestionId: "650000000000000000000011",
  publishedQuestionId: "650000000000000000000012",
  legacyQuestionId: "650000000000000000000013",
  withdrawnQuestionId: "650000000000000000000014",
  adminToken: "admin-token-of-hr-manager",
  adminUserId: "650000000000000000000100",
}));

/** メモリ上の重要論点（テストごとに作り直す） */
type StoredQuestion = {
  _id: string;
  themeId: string;
  questionText: string;
  status?: "draft" | "published" | "withdrawn";
  deletionStartedAt?: Date;
  withdrawal?: { reason: string; withdrawnAt: Date; withdrawnBy: string };
};
const store = vi.hoisted(() => ({ questions: [] as StoredQuestion[] }));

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

/**
 * 検索条件に論点が当てはまるかを判定する（このテストで使う、値の一致・$ne・$in・$nin・$exists だけに対応）
 */
const matches = vi.hoisted(
  () =>
    (question: Record<string, unknown>, condition: Record<string, unknown>) =>
      Object.entries(condition).every(([key, expected]) => {
        const actual = question[key];
        if (
          typeof expected === "object" &&
          expected !== null &&
          "$ne" in expected
        ) {
          return actual !== (expected as { $ne: unknown }).$ne;
        }
        if (
          typeof expected === "object" &&
          expected !== null &&
          "$in" in expected
        ) {
          return (expected as { $in: unknown[] }).$in
            .map(String)
            .includes(String(actual));
        }
        if (
          typeof expected === "object" &&
          expected !== null &&
          "$nin" in expected
        ) {
          return !(expected as { $nin: unknown[] }).$nin.includes(actual);
        }
        if (
          typeof expected === "object" &&
          expected !== null &&
          "$exists" in expected
        ) {
          return (
            (actual !== undefined) ===
            (expected as { $exists: boolean }).$exists
          );
        }
        return String(actual) === String(expected);
      })
);

/** 条件に当てはまる最初の論点を更新する（SharpQuestion.updateOne の簡易版） */
const updateStoredQuestion = vi.hoisted(
  () =>
    async (
      condition: Record<string, unknown>,
      update: { $set: Partial<StoredQuestion> }
    ) => {
      const question = store.questions.find((q) => matches(q, condition));
      if (question) Object.assign(question, update.$set);
      return { matchedCount: question ? 1 : 0 };
    }
);

vi.mock("../models/SharpQuestion.js", () => ({
  default: {
    find: vi.fn((condition: Record<string, unknown>) =>
      queryResolvingTo(
        store.questions.filter((question) => matches(question, condition))
      )
    ),
    findOne: vi.fn((condition: Record<string, unknown>) =>
      queryResolvingTo(
        store.questions.find((question) => matches(question, condition)) ?? null
      )
    ),
    findById: vi.fn((id: string) =>
      queryResolvingTo(
        store.questions.find((question) => question._id === id) ?? null
      )
    ),
    updateOne: vi.fn(updateStoredQuestion),
    deleteOne: vi.fn(async (condition: Record<string, unknown>) => {
      const before = store.questions.length;
      store.questions = store.questions.filter((q) => !matches(q, condition));
      return { deletedCount: before - store.questions.length };
    }),
  },
}));

/** deleteMany を持つモデルのモックを作る */
const deletableModelMock = vi.hoisted(() => () => ({
  deleteMany: vi.fn().mockResolvedValue({ deletedCount: 1 }),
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

// 最小寄与人数 k による生成の制限は、k が無効なテーマとして素通りさせる
vi.mock("../services/minContributorsService.js", () => ({
  selectVisibleQuestions: vi.fn(async (questions: unknown[]) => ({
    visibleQuestions: questions,
    hiddenCount: 0,
  })),
}));

// レポート類の生成を始めるコントローラーは、到達したことだけを返すモックにする
const respondAccepted = vi.hoisted(
  () => () =>
    vi.fn((_req, res) => {
      res.status(202).json({ message: "生成を開始しました" });
    })
);
vi.mock("../controllers/questionController.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../controllers/questionController.js")
  >()),
  triggerPolicyGeneration: respondAccepted(),
  triggerDigestGeneration: respondAccepted(),
  triggerVisualReportGeneration: respondAccepted(),
  triggerReportGeneration: respondAccepted(),
  triggerDebateAnalysisGeneration: respondAccepted(),
}));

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

import { triggerReportGeneration } from "../controllers/questionController.js";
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

/** 論点の API のパスを返す */
const questionPath = (themeId: string, questionId: string, suffix = "") =>
  `/api/themes/${themeId}/questions/${questionId}${suffix}`;

/** メモリ上の論点を ID で探す */
const storedQuestion = (questionId: string) =>
  store.questions.find((question) => question._id === questionId);

beforeEach(() => {
  vi.clearAllMocks();
  // 前提: テーマには、下書き・公開中・状態を持たない既存の論点が1件ずつある
  store.questions = [
    {
      _id: fixtures.draftQuestionId,
      themeId: fixtures.themeId,
      questionText: "在宅勤務と出社をどう両立させればよいだろうか？",
      status: "draft",
    },
    {
      _id: fixtures.publishedQuestionId,
      themeId: fixtures.themeId,
      questionText: "評価への納得感を高めるにはどうすればよいだろうか？",
      status: "published",
    },
    {
      _id: fixtures.legacyQuestionId,
      themeId: fixtures.themeId,
      questionText:
        "部署をまたいだ相談をしやすくするにはどうすればよいだろうか？",
    },
    {
      _id: fixtures.withdrawnQuestionId,
      themeId: fixtures.themeId,
      questionText: "評価面談を廃止するべきだろうか？",
      status: "withdrawn",
      withdrawal: {
        reason: "同じ内容の論点が別にあるため",
        withdrawnAt: new Date("2026-12-01T10:00:00+09:00"),
        withdrawnBy: fixtures.adminUserId,
      },
    },
  ];
});

describe("POST /api/themes/:themeId/questions/:questionId/publish", () => {
  test("管理者が下書きの論点を公開すると、公開中になる", async () => {
    const response = await request(app)
      .post(
        questionPath(fixtures.themeId, fixtures.draftQuestionId, "/publish")
      )
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(200);
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("published");
  });

  test.each([
    ["公開中の論点", fixtures.publishedQuestionId],
    ["状態を持たない既存の論点", fixtures.legacyQuestionId],
  ])("%s は公開済みのため 409 を返す", async (_label, questionId) => {
    const response = await request(app)
      .post(questionPath(fixtures.themeId, questionId, "/publish"))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(409);
  });

  test("URL のテーマに属さない論点は 404 を返し、公開しない", async () => {
    const response = await request(app)
      .post(
        questionPath(
          fixtures.otherThemeId,
          fixtures.draftQuestionId,
          "/publish"
        )
      )
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(404);
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("draft");
  });

  test("ログインしていない利用者には 401 を返し、公開しない", async () => {
    const response = await request(app).post(
      questionPath(fixtures.themeId, fixtures.draftQuestionId, "/publish")
    );

    expect(response.status).toBe(401);
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("draft");
  });
});

describe("DELETE /api/themes/:themeId/questions/:questionId", () => {
  test("管理者が下書きの論点を削除すると、論点と、ひもづくレポート類・「気になる」が削除される", async () => {
    const response = await request(app)
      .delete(questionPath(fixtures.themeId, fixtures.draftQuestionId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(200);
    expect(storedQuestion(fixtures.draftQuestionId)).toBeUndefined();
    // 論点にひもづくデータ
    const byQuestion = { questionId: fixtures.draftQuestionId };
    expect(QuestionLink.deleteMany).toHaveBeenCalledWith(byQuestion);
    expect(ReportExample.deleteMany).toHaveBeenCalledWith(byQuestion);
    expect(DebateAnalysis.deleteMany).toHaveBeenCalledWith(byQuestion);
    expect(DigestDraft.deleteMany).toHaveBeenCalledWith(byQuestion);
    expect(PolicyDraft.deleteMany).toHaveBeenCalledWith(byQuestion);
    expect(QuestionVisualReport.deleteMany).toHaveBeenCalledWith(byQuestion);
    // 論点への「気になる」だけを消し、課題・解決策への「気になる」は消さない
    expect(Like.deleteMany).toHaveBeenCalledWith({
      targetType: "question",
      targetId: fixtures.draftQuestionId,
    });
  });

  test("論点にひもづくチャットスレッド（参加者の会話）は削除しない", async () => {
    await request(app)
      .delete(questionPath(fixtures.themeId, fixtures.draftQuestionId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(ChatThread.deleteMany).not.toHaveBeenCalled();
  });

  test.each([
    ["公開中の論点", fixtures.publishedQuestionId],
    ["状態を持たない既存の論点", fixtures.legacyQuestionId],
  ])(
    "%s は参加者が見た可能性があるため 409 を返し、何も削除しない",
    async (_label, questionId) => {
      const response = await request(app)
        .delete(questionPath(fixtures.themeId, questionId))
        .set("Authorization", `Bearer ${fixtures.adminToken}`);

      expect(response.status).toBe(409);
      expect(storedQuestion(questionId)).toBeDefined();
      expect(QuestionLink.deleteMany).not.toHaveBeenCalled();
      expect(Like.deleteMany).not.toHaveBeenCalled();
    }
  );

  test("ログインしていない利用者には 401 を返し、何も削除しない", async () => {
    const response = await request(app).delete(
      questionPath(fixtures.themeId, fixtures.draftQuestionId)
    );

    expect(response.status).toBe(401);
    expect(storedQuestion(fixtures.draftQuestionId)).toBeDefined();
    expect(QuestionLink.deleteMany).not.toHaveBeenCalled();
  });

  test("URL のテーマに属さない論点は 404 を返し、何も削除しない", async () => {
    const response = await request(app)
      .delete(questionPath(fixtures.otherThemeId, fixtures.draftQuestionId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(404);
    expect(storedQuestion(fixtures.draftQuestionId)).toBeDefined();
    expect(Like.deleteMany).not.toHaveBeenCalled();
  });

  test("関連データの削除に失敗したら 500 を返し、論点本体は残す（再実行で削除しきれるようにする）", async () => {
    vi.mocked(PolicyDraft.deleteMany).mockRejectedValueOnce(
      new Error("MongoDB への接続が切れました")
    );

    const response = await request(app)
      .delete(questionPath(fixtures.themeId, fixtures.draftQuestionId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(500);
    expect(storedQuestion(fixtures.draftQuestionId)).toBeDefined();
  });

  test.each([
    ["テーマ ID", "not-an-object-id", fixtures.draftQuestionId],
    ["論点 ID", fixtures.themeId, "not-an-object-id"],
  ])("%s の形式が不正なら 400 を返す", async (_label, themeId, questionId) => {
    const response = await request(app)
      .delete(questionPath(themeId, questionId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(400);
    expect(store.questions).toHaveLength(4);
  });
});

describe("下書きの論点でのレポート類の生成", () => {
  test.each([
    "/generate-policy",
    "/generate-digest",
    "/generate-visual-report",
    "/generate-report",
    "/generate-debate-analysis",
  ])("下書きの論点では %s を 409 で断り、生成を始めない", async (suffix) => {
    const response = await request(app)
      .post(questionPath(fixtures.themeId, fixtures.draftQuestionId, suffix))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(409);
  });

  test("公開中の論点では、これまでどおり生成を始める", async () => {
    // 生成を断る仕組みが、公開中の論点を通すことの確認（上のテストが生成の到達を検知できることを示す）
    const response = await request(app)
      .post(
        questionPath(
          fixtures.themeId,
          fixtures.publishedQuestionId,
          "/generate-report"
        )
      )
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(202);
    expect(triggerReportGeneration).toHaveBeenCalledTimes(1);
  });
});

describe("公開と削除が重なった場合", () => {
  /** 公開の API を呼ぶ */
  const publish = () =>
    request(app)
      .post(
        questionPath(fixtures.themeId, fixtures.draftQuestionId, "/publish")
      )
      .set("Authorization", `Bearer ${fixtures.adminToken}`);
  /** 削除の API を呼ぶ */
  const remove = () =>
    request(app)
      .delete(questionPath(fixtures.themeId, fixtures.draftQuestionId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

  test("関連データを削除している途中に公開の操作が届いたら、公開せずに 409 を返し、削除をやりきる", async () => {
    // 前提: 削除は、政策ドラフトの削除で待たされている
    let finishPolicyDeletion: () => void = () => {};
    vi.mocked(PolicyDraft.deleteMany).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishPolicyDeletion = () => resolve({ deletedCount: 0 } as never);
        }) as never
    );
    const deletion = remove().then((response) => response);
    await vi.waitFor(() => expect(PolicyDraft.deleteMany).toHaveBeenCalled());

    // 削除の途中に公開の操作が届く
    const publishResponse = await publish();
    finishPolicyDeletion();
    const deleteResponse = await deletion;

    // 検証: 公開は拒否され、論点は削除される（公開した論点のデータを消すことはない）
    expect(publishResponse.status).toBe(409);
    expect(deleteResponse.status).toBe(200);
    expect(storedQuestion(fixtures.draftQuestionId)).toBeUndefined();
  });

  test("削除が途中で失敗した論点は、公開できず、削除の再実行で削除しきれる", async () => {
    vi.mocked(PolicyDraft.deleteMany).mockRejectedValueOnce(
      new Error("MongoDB への接続が切れました")
    );
    expect((await remove()).status).toBe(500);

    // 検証: 一部のデータを消した論点を、参加者に公開しない
    expect((await publish()).status).toBe(409);
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("draft");

    // 検証: 削除を再実行すると削除しきれる
    expect((await remove()).status).toBe(200);
    expect(storedQuestion(fixtures.draftQuestionId)).toBeUndefined();
  });

  test("公開した論点の削除は 409 を返し、ひもづくデータを1件も消さない", async () => {
    expect((await publish()).status).toBe(200);

    expect((await remove()).status).toBe(409);
    expect(QuestionLink.deleteMany).not.toHaveBeenCalled();
    expect(Like.deleteMany).not.toHaveBeenCalled();
  });
});

describe("POST /api/themes/:themeId/questions/:questionId/withdraw（issue #272）", () => {
  /** 取り下げの API を呼ぶ */
  const withdraw = (
    questionId: string,
    body: unknown,
    themeId = fixtures.themeId
  ) =>
    request(app)
      .post(questionPath(themeId, questionId, "/withdraw"))
      .set("Authorization", `Bearer ${fixtures.adminToken}`)
      .send(body as object);

  test.each([
    ["公開中の論点", fixtures.publishedQuestionId],
    ["状態を持たない既存の論点", fixtures.legacyQuestionId],
  ])(
    "%sを取り下げると、理由・日時・取り下げた管理者を記録して残す",
    async (_label, questionId) => {
      const before = new Date();

      const response = await withdraw(questionId, {
        reason: "  ほかの論点と内容が重なっているため  ",
      });

      // 検証: 論点は削除されずに残り、取り下げの記録が付く（理由は前後の空白を除く）
      expect(response.status).toBe(200);
      const question = storedQuestion(questionId);
      expect(question?.status).toBe("withdrawn");
      expect(question?.withdrawal?.reason).toBe(
        "ほかの論点と内容が重なっているため"
      );
      expect(String(question?.withdrawal?.withdrawnBy)).toBe(
        fixtures.adminUserId
      );
      expect(
        question?.withdrawal?.withdrawnAt.getTime()
      ).toBeGreaterThanOrEqual(before.getTime());
    }
  );

  test("取り下げても、論点にひもづくデータは消さない", async () => {
    await withdraw(fixtures.publishedQuestionId, {
      reason: "ほかの論点と内容が重なっているため",
    });

    expect(QuestionLink.deleteMany).not.toHaveBeenCalled();
    expect(Like.deleteMany).not.toHaveBeenCalled();
  });

  test.each([
    ["理由がない", {}],
    ["理由が空白だけの", { reason: "   " }],
    ["理由が文字列でない", { reason: 123 }],
    ["理由が長すぎる", { reason: "あ".repeat(501) }],
  ])("%s場合は 400 を返し、取り下げない", async (_label, body) => {
    const response = await withdraw(fixtures.publishedQuestionId, body);

    expect(response.status).toBe(400);
    expect(storedQuestion(fixtures.publishedQuestionId)?.status).toBe(
      "published"
    );
  });

  test("下書きの論点は取り下げられず、409 を返す（下書きは削除で整理する）", async () => {
    const response = await withdraw(fixtures.draftQuestionId, {
      reason: "不要になったため",
    });

    expect(response.status).toBe(409);
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("draft");
  });

  test("取り下げ済みの論点は 409 を返し、最初の記録を書き換えない", async () => {
    const response = await withdraw(fixtures.withdrawnQuestionId, {
      reason: "別の理由で取り下げ直す",
    });

    expect(response.status).toBe(409);
    expect(
      storedQuestion(fixtures.withdrawnQuestionId)?.withdrawal?.reason
    ).toBe("同じ内容の論点が別にあるため");
  });

  test("URL のテーマに属さない論点は 404 を返し、取り下げない", async () => {
    const response = await withdraw(
      fixtures.publishedQuestionId,
      { reason: "不要になったため" },
      fixtures.otherThemeId
    );

    expect(response.status).toBe(404);
    expect(storedQuestion(fixtures.publishedQuestionId)?.status).toBe(
      "published"
    );
  });

  test("ログインしていない利用者には 401 を返し、取り下げない", async () => {
    const response = await request(app)
      .post(
        questionPath(
          fixtures.themeId,
          fixtures.publishedQuestionId,
          "/withdraw"
        )
      )
      .send({ reason: "不要になったため" });

    expect(response.status).toBe(401);
    expect(storedQuestion(fixtures.publishedQuestionId)?.status).toBe(
      "published"
    );
  });

  test("取り下げた論点は、公開も削除もできない", async () => {
    const publishResponse = await request(app)
      .post(
        questionPath(fixtures.themeId, fixtures.withdrawnQuestionId, "/publish")
      )
      .set("Authorization", `Bearer ${fixtures.adminToken}`);
    const deleteResponse = await request(app)
      .delete(questionPath(fixtures.themeId, fixtures.withdrawnQuestionId))
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(publishResponse.status).toBe(409);
    expect(deleteResponse.status).toBe(409);
    expect(storedQuestion(fixtures.withdrawnQuestionId)?.status).toBe(
      "withdrawn"
    );
  });

  test.each([
    "generate-policy",
    "generate-digest",
    "generate-visual-report",
    "generate-report",
    "generate-debate-analysis",
  ])("取り下げた論点では %s を始めず、409 を返す", async (route) => {
    const response = await request(app)
      .post(
        questionPath(
          fixtures.themeId,
          fixtures.withdrawnQuestionId,
          `/${route}`
        )
      )
      .set("Authorization", `Bearer ${fixtures.adminToken}`);

    expect(response.status).toBe(409);
  });
});

describe("公開と同時に、古い公開中の論点をまとめて取り下げる（issue #293）", () => {
  /** 下書きを公開し、指定した論点を取り下げるリクエストを送る */
  const publishWithWithdrawals = (body: Record<string, unknown>) =>
    request(app)
      .post(
        questionPath(fixtures.themeId, fixtures.draftQuestionId, "/publish")
      )
      .set("Authorization", `Bearer ${fixtures.adminToken}`)
      .send(body);

  const reason = "論点を作り直したため";

  afterEach(() => {
    // 一部の取り下げを失敗させるテストが差し替えた実装を、メモリ上の論点の更新に戻す
    vi.mocked(SharpQuestion.updateOne).mockImplementation(
      updateStoredQuestion as never
    );
  });

  test("下書きを公開し、選んだ公開中の論点（状態を持たない既存の論点を含む）を同じ理由で取り下げる", async () => {
    const response = await publishWithWithdrawals({
      withdrawQuestionIds: [
        fixtures.publishedQuestionId,
        fixtures.legacyQuestionId,
      ],
      withdrawalReason: `  ${reason}  `,
    });

    expect(response.status).toBe(200);
    expect(response.body.failedWithdrawalQuestionIds).toEqual([]);
    // 下書きは公開中になる
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("published");
    // 選んだ2件は、前後の空白を除いた理由と、操作した管理者で取り下げられる
    for (const questionId of [
      fixtures.publishedQuestionId,
      fixtures.legacyQuestionId,
    ]) {
      const question = storedQuestion(questionId);
      expect(question?.status).toBe("withdrawn");
      expect(question?.withdrawal?.reason).toBe(reason);
      expect(String(question?.withdrawal?.withdrawnBy)).toBe(
        fixtures.adminUserId
      );
    }
  });

  test("取り下げる論点を選ばなければ、公開だけを行う", async () => {
    const response = await publishWithWithdrawals({});

    expect(response.status).toBe(200);
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("published");
    expect(storedQuestion(fixtures.publishedQuestionId)?.status).toBe(
      "published"
    );
  });

  test.each([
    ["取り下げ済みの論点", () => fixtures.withdrawnQuestionId],
    ["公開する下書きそのもの", () => fixtures.draftQuestionId],
    ["URL のテーマに属さない論点", () => "650000000000000000000099"],
    ["ID の形式が不正な値", () => "not-an-object-id"],
  ])(
    "取り下げる論点に%sが含まれると 400 を返し、公開も取り下げも行わない",
    async (_label, invalidId) => {
      const response = await publishWithWithdrawals({
        withdrawQuestionIds: [fixtures.publishedQuestionId, invalidId()],
        withdrawalReason: reason,
      });

      expect(response.status).toBe(400);
      expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("draft");
      expect(storedQuestion(fixtures.publishedQuestionId)?.status).toBe(
        "published"
      );
    }
  );

  test.each([
    ["空", "   "],
    ["501文字", "あ".repeat(501)],
  ])(
    "取り下げる論点を選んだのに理由が%sなら 400 を返し、何も変えない",
    async (_label, invalidReason) => {
      const response = await publishWithWithdrawals({
        withdrawQuestionIds: [fixtures.publishedQuestionId],
        withdrawalReason: invalidReason,
      });

      expect(response.status).toBe(400);
      expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("draft");
      expect(storedQuestion(fixtures.publishedQuestionId)?.status).toBe(
        "published"
      );
    }
  );

  test("取り下げる論点が配列でなければ 400 を返す", async () => {
    const response = await publishWithWithdrawals({
      withdrawQuestionIds: fixtures.publishedQuestionId,
      withdrawalReason: reason,
    });

    expect(response.status).toBe(400);
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("draft");
  });

  test("公開できなかったとき（公開済みの論点を公開しようとした）は、取り下げも行わない", async () => {
    const response = await request(app)
      .post(
        questionPath(fixtures.themeId, fixtures.publishedQuestionId, "/publish")
      )
      .set("Authorization", `Bearer ${fixtures.adminToken}`)
      .send({
        withdrawQuestionIds: [fixtures.legacyQuestionId],
        withdrawalReason: reason,
      });

    expect(response.status).toBe(409);
    expect(storedQuestion(fixtures.legacyQuestionId)?.status).toBeUndefined();
  });

  test("公開した後の取り下げが一部失敗したときは、公開は保ったまま、失敗した論点を返す", async () => {
    // 前提: 状態を持たない既存の論点の取り下げだけが、DB の障害で失敗する
    vi.mocked(SharpQuestion.updateOne).mockImplementation(((
      condition: Record<string, unknown>,
      update: { $set: Partial<StoredQuestion> }
    ) =>
      condition._id === fixtures.legacyQuestionId
        ? Promise.reject(new Error("DB への接続が切れました"))
        : updateStoredQuestion(condition, update)) as never);

    const response = await publishWithWithdrawals({
      withdrawQuestionIds: [
        fixtures.publishedQuestionId,
        fixtures.legacyQuestionId,
      ],
      withdrawalReason: reason,
    });

    expect(response.status).toBe(200);
    expect(response.body.failedWithdrawalQuestionIds).toEqual([
      fixtures.legacyQuestionId,
    ]);
    expect(storedQuestion(fixtures.draftQuestionId)?.status).toBe("published");
    expect(storedQuestion(fixtures.publishedQuestionId)?.status).toBe(
      "withdrawn"
    );
    expect(storedQuestion(fixtures.legacyQuestionId)?.status).toBeUndefined();
  });
});
