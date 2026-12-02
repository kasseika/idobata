/**
 * 管理者ユーザーの一覧・更新・削除 API テスト（issue #194）
 *
 * 目的: GET /api/auth/users・PUT /api/auth/users/:id・DELETE /api/auth/users/:id が、
 *       admin だけに使え、管理者がいなくならないための制限を守ることを検証する。
 * 前提: 実際の authRoutes を server.ts と同じ /api/auth にマウントする。
 *       JWT の検証（authService.verifyToken）はトークン文字列からユーザーIDを引く形にモックする。
 *       AdminUser モデルは、メモリ上の配列でユーザーを保持する偽物に置き換える。
 *       protect は実物のため、削除したユーザーのトークンが使えなくなることも確かめられる。
 */
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

/** 偽の AdminUser が保持する1人分のデータ */
type StoredUser = {
  _id: string;
  name: string;
  email: string;
  password: string;
  role: "admin" | "editor";
  lastLogin: Date | null;
  createdAt: Date;
};

const fixtures = vi.hoisted(() => ({
  // トークンは Authorization ヘッダに載せるため ASCII にする
  tokenToUserId: {
    "token-of-office-admin": "650000000000000000000010",
    "token-of-second-admin": "650000000000000000000011",
    "token-of-editor": "650000000000000000000012",
  } as Record<string, string>,
  officeAdminId: "650000000000000000000010",
  secondAdminId: "650000000000000000000011",
  editorId: "650000000000000000000012",
  missingUserId: "650000000000000000000099",
}));

/**
 * メモリ上の AdminUser。テストごとに users を入れ替える。
 * コントローラーとミドルウェアが使うクエリだけを実装する。
 */
const store = vi.hoisted(() => {
  const state: { users: StoredUser[] } = { users: [] };

  /** 保存済みデータから、save()・deleteOne() を持つドキュメントを作る */
  const toDocument = (stored: StoredUser) => {
    const doc = {
      ...stored,
      save: vi.fn(async () => {
        const index = state.users.findIndex((u) => u._id === doc._id);
        state.users[index] = {
          _id: doc._id,
          name: doc.name,
          email: doc.email,
          password: doc.password,
          role: doc.role,
          lastLogin: doc.lastLogin,
          createdAt: doc.createdAt,
        };
        return doc;
      }),
      deleteOne: vi.fn(async () => {
        state.users = state.users.filter((u) => u._id !== doc._id);
      }),
    };
    return doc;
  };

  const model = {
    findById: vi.fn(async (id: unknown) => {
      const found = state.users.find((u) => u._id === String(id));
      return found ? toDocument(found) : null;
    }),
    find: vi.fn(() => ({
      sort: vi.fn(async () =>
        [...state.users]
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map(toDocument)
      ),
    })),
    findOne: vi.fn(
      async (filter: { email: string; _id?: { $ne: unknown } }) => {
        const found = state.users.find(
          (u) =>
            u.email === filter.email &&
            (filter._id === undefined || u._id !== String(filter._id.$ne))
        );
        return found ? toDocument(found) : null;
      }
    ),
    countDocuments: vi.fn(
      async (filter: { role?: string } = {}) =>
        state.users.filter(
          (u) => filter.role === undefined || u.role === filter.role
        ).length
    ),
  };

  return { state, model };
});

vi.mock("../models/AdminUser.js", () => ({ default: store.model }));
vi.mock("../services/auth/authService.js", () => ({
  default: {
    authenticate: vi.fn(),
    verifyToken: vi.fn((token: string) => {
      const id = fixtures.tokenToUserId[token];
      if (!id) throw new Error("invalid token");
      return { id };
    }),
  },
}));

import authRoutes from "../routes/authRoutes.js";

const app = express();
app.use("/api/auth", authRoutes);

/** 研修事務局の管理者・もう1人の管理者・編集者の3人がいる状態を作る */
const seedUsers = () => {
  store.state.users = [
    {
      _id: fixtures.officeAdminId,
      name: "研修事務局 田中",
      email: "tanaka@example.com",
      password: "ハッシュ済みのパスワード（田中）",
      role: "admin",
      lastLogin: new Date("2026-11-30T09:00:00Z"),
      createdAt: new Date("2026-01-01T00:00:00Z"),
    },
    {
      _id: fixtures.secondAdminId,
      name: "人事部 佐藤",
      email: "sato@example.com",
      password: "ハッシュ済みのパスワード（佐藤）",
      role: "admin",
      lastLogin: null,
      createdAt: new Date("2026-02-01T00:00:00Z"),
    },
    {
      _id: fixtures.editorId,
      name: "広報 鈴木",
      email: "suzuki@example.com",
      password: "ハッシュ済みのパスワード（鈴木）",
      role: "editor",
      lastLogin: null,
      createdAt: new Date("2026-03-01T00:00:00Z"),
    },
  ];
};

const asOfficeAdmin = { Authorization: "Bearer token-of-office-admin" };
const asEditor = { Authorization: "Bearer token-of-editor" };

const findStored = (id: string) => store.state.users.find((u) => u._id === id);

describe("管理者ユーザーの管理 API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedUsers();
  });

  describe("GET /api/auth/users（一覧）", () => {
    test("admin には、作成日時の古い順にユーザーの一覧が返り、パスワードは含まれないこと", async () => {
      const response = await request(app)
        .get("/api/auth/users")
        .set(asOfficeAdmin);

      expect(response.status).toBe(200);
      expect(response.body.users).toEqual([
        {
          id: fixtures.officeAdminId,
          name: "研修事務局 田中",
          email: "tanaka@example.com",
          role: "admin",
          lastLogin: "2026-11-30T09:00:00.000Z",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: fixtures.secondAdminId,
          name: "人事部 佐藤",
          email: "sato@example.com",
          role: "admin",
          lastLogin: null,
          createdAt: "2026-02-01T00:00:00.000Z",
        },
        {
          id: fixtures.editorId,
          name: "広報 鈴木",
          email: "suzuki@example.com",
          role: "editor",
          lastLogin: null,
          createdAt: "2026-03-01T00:00:00.000Z",
        },
      ]);
    });

    test("editor には 403 を返すこと", async () => {
      const response = await request(app).get("/api/auth/users").set(asEditor);

      expect(response.status).toBe(403);
    });

    test("トークンがなければ 401 を返すこと", async () => {
      const response = await request(app).get("/api/auth/users");

      expect(response.status).toBe(401);
    });
  });

  describe("PUT /api/auth/users/:id（更新）", () => {
    test("名前・メールアドレス・役割を更新でき、更新後のユーザーが返ること", async () => {
      const response = await request(app)
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({
          name: "広報部 鈴木一郎",
          email: "Ichiro.Suzuki@Example.com",
          role: "admin",
        });

      expect(response.status).toBe(200);
      expect(response.body.user).toEqual({
        id: fixtures.editorId,
        name: "広報部 鈴木一郎",
        email: "ichiro.suzuki@example.com",
        role: "admin",
      });
      // パスワードを送らなければ、パスワードは変わらない
      expect(findStored(fixtures.editorId)).toMatchObject({
        name: "広報部 鈴木一郎",
        email: "ichiro.suzuki@example.com",
        role: "admin",
        password: "ハッシュ済みのパスワード（鈴木）",
      });
    });

    test("パスワードを送ると、save() を通して新しいパスワードが保存されること", async () => {
      // 前提: ハッシュ化は AdminUser の pre("save") フックで行うため、
      //       更新クエリ（findByIdAndUpdate 等）ではなく save() で保存する必要がある
      const response = await request(app)
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({
          name: "広報 鈴木",
          email: "suzuki@example.com",
          role: "editor",
          password: "新しいパスワード2026",
        });

      expect(response.status).toBe(200);
      expect(findStored(fixtures.editorId)?.password).toBe(
        "新しいパスワード2026"
      );
    });

    test("パスワードが空文字なら、パスワードは変わらないこと", async () => {
      const response = await request(app)
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({
          name: "広報 鈴木",
          email: "suzuki@example.com",
          role: "editor",
          password: "",
        });

      expect(response.status).toBe(200);
      expect(findStored(fixtures.editorId)?.password).toBe(
        "ハッシュ済みのパスワード（鈴木）"
      );
    });

    test("ほかのユーザーと同じメールアドレスにすると 400 を返し、更新しないこと", async () => {
      const response = await request(app)
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({ name: "広報 鈴木", email: "SATO@example.com", role: "editor" });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe(
        "このメールアドレスは既に使用されています"
      );
      expect(findStored(fixtures.editorId)?.email).toBe("suzuki@example.com");
    });

    test("自分のメールアドレスのまま更新しても、重複とみなさないこと", async () => {
      const response = await request(app)
        .put(`/api/auth/users/${fixtures.officeAdminId}`)
        .set(asOfficeAdmin)
        .send({
          name: "研修事務局 田中太郎",
          email: "tanaka@example.com",
          role: "admin",
        });

      expect(response.status).toBe(200);
      expect(findStored(fixtures.officeAdminId)?.name).toBe(
        "研修事務局 田中太郎"
      );
    });

    test("名前またはメールアドレスが空なら 400 を返すこと", async () => {
      const response = await request(app)
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({ name: "", email: "suzuki@example.com", role: "editor" });

      expect(response.status).toBe(400);
      expect(findStored(fixtures.editorId)?.name).toBe("広報 鈴木");
    });

    test("役割が admin / editor 以外なら 400 を返すこと", async () => {
      const response = await request(app)
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({
          name: "広報 鈴木",
          email: "suzuki@example.com",
          role: "owner",
        });

      expect(response.status).toBe(400);
      expect(findStored(fixtures.editorId)?.role).toBe("editor");
    });

    test("自分自身を editor に変更しようとすると 400 を返し、役割は変わらないこと", async () => {
      // 前提: 管理者が2人いるため最後の admin ではないが、うっかり権限を失うのを防ぐ
      const response = await request(app)
        .put(`/api/auth/users/${fixtures.officeAdminId}`)
        .set(asOfficeAdmin)
        .send({
          name: "研修事務局 田中",
          email: "tanaka@example.com",
          role: "editor",
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("自分自身の役割は変更できません");
      expect(findStored(fixtures.officeAdminId)?.role).toBe("admin");
    });

    test("最後の1人の admin を editor に変更しようとすると 400 を返すこと", async () => {
      // 前提: 操作者の田中さん自身が admin のため、通常は admin が2人以上いる。
      //       別の画面で田中さんが同時に降格された等で、admin の数が1と数えられる状況を作る
      store.model.countDocuments.mockResolvedValueOnce(1);

      const response = await request(app)
        .put(`/api/auth/users/${fixtures.secondAdminId}`)
        .set(asOfficeAdmin)
        .send({
          name: "人事部 佐藤",
          email: "sato@example.com",
          role: "editor",
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe(
        "最後の管理者（admin）は editor に変更できません"
      );
      expect(findStored(fixtures.secondAdminId)?.role).toBe("admin");
    });

    test("admin が2人以上いれば、ほかの admin を editor に変更できること", async () => {
      const response = await request(app)
        .put(`/api/auth/users/${fixtures.secondAdminId}`)
        .set(asOfficeAdmin)
        .send({
          name: "人事部 佐藤",
          email: "sato@example.com",
          role: "editor",
        });

      expect(response.status).toBe(200);
      expect(findStored(fixtures.secondAdminId)?.role).toBe("editor");
    });

    test("存在しないユーザーなら 404 を返すこと", async () => {
      const response = await request(app)
        .put(`/api/auth/users/${fixtures.missingUserId}`)
        .set(asOfficeAdmin)
        .send({ name: "誰か", email: "someone@example.com", role: "editor" });

      expect(response.status).toBe(404);
    });

    test("ID の形式が不正なら 404 を返すこと", async () => {
      const response = await request(app)
        .put("/api/auth/users/not-an-object-id")
        .set(asOfficeAdmin)
        .send({ name: "誰か", email: "someone@example.com", role: "editor" });

      expect(response.status).toBe(404);
    });

    test("editor には 403 を返し、更新しないこと", async () => {
      const response = await request(app)
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asEditor)
        .send({
          name: "広報 鈴木",
          email: "suzuki@example.com",
          role: "admin",
        });

      expect(response.status).toBe(403);
      expect(findStored(fixtures.editorId)?.role).toBe("editor");
    });
  });

  describe("DELETE /api/auth/users/:id（削除）", () => {
    test("ほかのユーザーを削除でき、削除されたユーザーのトークンは使えなくなること", async () => {
      const response = await request(app)
        .delete(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin);

      expect(response.status).toBe(200);
      expect(findStored(fixtures.editorId)).toBeUndefined();

      // 削除された鈴木さんのトークン（有効期限内）でも、API を使えない
      const meResponse = await request(app).get("/api/auth/me").set(asEditor);
      expect(meResponse.status).toBe(401);
    });

    test("自分自身は削除できず 400 を返すこと", async () => {
      const response = await request(app)
        .delete(`/api/auth/users/${fixtures.officeAdminId}`)
        .set(asOfficeAdmin);

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("自分自身は削除できません");
      expect(findStored(fixtures.officeAdminId)).toBeDefined();
    });

    test("最後の1人の admin は削除できず 400 を返すこと", async () => {
      // 前提: 操作者の田中さん自身が admin のため、通常は admin が2人以上いる。
      //       別の画面で田中さんが同時に降格された等で、admin の数が1と数えられる状況を作る
      store.model.countDocuments.mockResolvedValueOnce(1);

      const response = await request(app)
        .delete(`/api/auth/users/${fixtures.secondAdminId}`)
        .set(asOfficeAdmin);

      expect(response.status).toBe(400);
      expect(response.body.message).toBe(
        "最後の管理者（admin）は削除できません"
      );
      expect(findStored(fixtures.secondAdminId)).toBeDefined();
    });

    test("admin が2人以上いれば、ほかの admin を削除できること", async () => {
      const response = await request(app)
        .delete(`/api/auth/users/${fixtures.secondAdminId}`)
        .set(asOfficeAdmin);

      expect(response.status).toBe(200);
      expect(findStored(fixtures.secondAdminId)).toBeUndefined();
    });

    test("存在しないユーザーなら 404 を返すこと", async () => {
      const response = await request(app)
        .delete(`/api/auth/users/${fixtures.missingUserId}`)
        .set(asOfficeAdmin);

      expect(response.status).toBe(404);
    });

    test("editor には 403 を返し、削除しないこと", async () => {
      const response = await request(app)
        .delete(`/api/auth/users/${fixtures.secondAdminId}`)
        .set(asEditor);

      expect(response.status).toBe(403);
      expect(findStored(fixtures.secondAdminId)).toBeDefined();
    });
  });
});
