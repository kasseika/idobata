/**
 * テーマの新規作成と、テーマ設定の下書きを AI に作らせるAPIのテスト（issue #201, #241）
 *
 * 目的: 2つのAPIの振る舞いを、HTTP の応答として検証する。
 *       - POST /api/themes/untitled: 仮のタイトル「無題のテーマ」で draft のテーマを作る。
 *         同じタイトルのテーマがあれば「無題のテーマ 2」「無題のテーマ 3」…と、空いている一番小さい番号を付ける
 *       - POST /api/themes/:themeId/draft: フォームに入力中のタイトル・説明・タグ、テーマの参考資料（あれば）、
 *         任意の「参加者に聞きたいこと」から、タイトル・説明・タグの下書きを AI に作らせて返す。テーマは保存しない
 *         - どのステータスのテーマでも使える
 *         - 参考資料・説明・「参加者に聞きたいこと」のどれもないときは作らない（材料なしで想像で書かせないため）
 *         - 仮のタイトル（「無題のテーマ」）は、材料として AI に渡さない
 *         - AI の出力の形が違う・呼び出しに失敗したときは 502 を返す（壊れた下書きを返さない）
 *       - どちらも管理者（admin）だけが使える
 * 前提: 実際のルーターとコントローラーを使い、Mongoose のモデルと LLM の呼び出しをモックする。
 *       JWT の検証と管理者ユーザーの取得もモックする。
 */
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

const fixtures = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  missingThemeId: "650000000000000000000099",
  // トークンは Authorization ヘッダに載せるため ASCII にする
  adminToken: "token-of-general-affairs-admin",
  editorToken: "token-of-editor-without-admin-role",
  adminUserId: "650000000000000000000010",
  editorUserId: "650000000000000000000011",
}));

/** テストごとに作り直す、メモリ上のデータベース */
const fakeDb = vi.hoisted(() => ({
  themes: new Map<string, { _id: string; title: string; status: string }>(),
  documents: [] as {
    themeId: string;
    fileName: string;
    text: string;
    createdAt: Date;
  }[],
  nextId: 100,
}));

vi.mock("../models/Theme.js", () => ({
  default: {
    find: vi.fn((filter: { title: { $regex: RegExp } }) => ({
      select: () => ({
        lean: async () =>
          [...fakeDb.themes.values()].filter((theme) =>
            filter.title.$regex.test(theme.title)
          ),
      }),
    })),
    findById: vi.fn((id: string) => ({
      select: () => ({
        lean: async () => fakeDb.themes.get(id) ?? null,
      }),
    })),
    create: vi.fn(async (fields: { title: string; status: string }) => {
      const _id = `65000000000000000000${String(fakeDb.nextId++).padStart(4, "0")}`;
      const theme = { _id, ...fields };
      fakeDb.themes.set(_id, theme);
      return theme;
    }),
  },
}));

vi.mock("../models/ThemeDocument.js", () => ({
  default: {
    find: vi.fn((filter: { themeId: string }) => ({
      sort: () => ({
        lean: async () =>
          fakeDb.documents
            .filter((doc) => doc.themeId === filter.themeId)
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
      }),
    })),
  },
}));

vi.mock("../services/llmService.js", () => ({ callLLM: vi.fn() }));

vi.mock("../services/auth/authService.js", () => ({
  default: {
    verifyToken: vi.fn((token: string) => {
      if (token === fixtures.adminToken) return { id: fixtures.adminUserId };
      if (token === fixtures.editorToken) return { id: fixtures.editorUserId };
      throw new Error("トークンが無効です");
    }),
  },
}));
vi.mock("../models/AdminUser.js", () => ({
  default: {
    findById: vi.fn(async (id: string) => {
      if (id === fixtures.adminUserId) {
        return { _id: id, email: "soumu@example.co.jp", role: "admin" };
      }
      if (id === fixtures.editorUserId) {
        return { _id: id, email: "henshu@example.co.jp", role: "editor" };
      }
      return null;
    }),
  },
}));

import {
  MAX_THEME_DRAFT_PURPOSE_CHARS,
  THEME_DRAFT_INSTRUCTION,
} from "../constants/themeDraft.js";
import themeDraftRoutes from "../routes/themeDraftRoutes.js";
import { callLLM } from "../services/llmService.js";

/** server.ts と同じパスにルーターをマウントしたアプリを作る */
const createApp = () => {
  const app = express();
  app.use("/api/themes", themeDraftRoutes);
  return app;
};

const adminAuth = `Bearer ${fixtures.adminToken}`;
const editorAuth = `Bearer ${fixtures.editorToken}`;

/** テーマを登録する */
const givenTheme = (
  title: string,
  status = "draft",
  themeId = `65000000000000000000${String(fakeDb.nextId++).padStart(4, "0")}`
) => {
  fakeDb.themes.set(themeId, { _id: themeId, title, status });
};

/** テーマに参考資料を登録する */
const givenDocument = (fileName: string, text: string, minute: number) => {
  fakeDb.documents.push({
    themeId: fixtures.themeId,
    fileName,
    text,
    createdAt: new Date(`2026-12-01T09:${String(minute).padStart(2, "0")}:00Z`),
  });
};

/** 正しい形の AI の出力 */
const validDraftOutput = {
  title: "在宅勤務の制度の見直し",
  description:
    "在宅勤務の日数や申請の方法について、働き方の実情に合っているかを話し合います。",
  tags: ["働き方", "在宅勤務"],
};

/** 作った直後のテーマのフォームの内容（仮のタイトルだけ） */
const untitledCurrent = { title: "無題のテーマ", description: "", tags: [] };

/** 下書きを頼む。フォームの内容（current）を指定しなければ、作った直後の内容を送る */
const postDraft = (body: Record<string, unknown> = {}, themeId?: string) =>
  request(createApp())
    .post(`/api/themes/${themeId ?? fixtures.themeId}/draft`)
    .set("Authorization", adminAuth)
    .send({ current: untitledCurrent, ...body });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fakeDb.themes.clear();
  fakeDb.documents = [];
  fakeDb.nextId = 100;
});

describe("POST /api/themes/untitled（仮のタイトルでテーマを作る）", () => {
  test("同じタイトルのテーマがなければ、「無題のテーマ」の draft のテーマを作って返す", async () => {
    givenTheme("在宅勤務の制度の見直し", "active");

    const res = await request(createApp())
      .post("/api/themes/untitled")
      .set("Authorization", adminAuth);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ title: "無題のテーマ", status: "draft" });
    // 作ったテーマが保存されている
    expect(fakeDb.themes.get(res.body._id)).toMatchObject({
      title: "無題のテーマ",
      status: "draft",
    });
  });

  test("「無題のテーマ」と「無題のテーマ 2」があれば、「無題のテーマ 3」で作る", async () => {
    givenTheme("無題のテーマ");
    givenTheme("無題のテーマ 2");

    const res = await request(createApp())
      .post("/api/themes/untitled")
      .set("Authorization", adminAuth);

    expect(res.status).toBe(201);
    expect(res.body.title).toBe("無題のテーマ 3");
  });

  test("番号に空きがあれば、空いている一番小さい番号を使う", async () => {
    // 「無題のテーマ 2」は削除された後の状態
    givenTheme("無題のテーマ");
    givenTheme("無題のテーマ 3");

    const res = await request(createApp())
      .post("/api/themes/untitled")
      .set("Authorization", adminAuth);

    expect(res.body.title).toBe("無題のテーマ 2");
  });

  test("「無題のテーマ」がなければ、他の番号のテーマがあっても「無題のテーマ」で作る", async () => {
    givenTheme("無題のテーマ 2");

    const res = await request(createApp())
      .post("/api/themes/untitled")
      .set("Authorization", adminAuth);

    expect(res.body.title).toBe("無題のテーマ");
  });

  test("「無題のテーマ」で始まるだけの別のタイトルは、番号の判定に数えない", async () => {
    givenTheme("無題のテーマ（総務部）");

    const res = await request(createApp())
      .post("/api/themes/untitled")
      .set("Authorization", adminAuth);

    expect(res.body.title).toBe("無題のテーマ");
  });

  test("管理者でなければ 403 を返し、テーマを作らない", async () => {
    const res = await request(createApp())
      .post("/api/themes/untitled")
      .set("Authorization", editorAuth);

    expect(res.status).toBe(403);
    expect(fakeDb.themes.size).toBe(0);
  });
});

describe("POST /api/themes/:themeId/draft（テーマの情報から下書きを作る）", () => {
  beforeEach(() => {
    givenTheme("無題のテーマ", "draft", fixtures.themeId);
  });

  test("参考資料の全文と「何を聞きたいか」と、外させない指示を AI に渡し、下書きを返す", async () => {
    givenDocument(
      "就業規則.md",
      "在宅勤務は週2日まで認められています。申請は前日までに上長へ行います。",
      0
    );
    givenDocument(
      "社員アンケート.txt",
      "在宅勤務を増やしたい人が6割でした。",
      1
    );
    vi.mocked(callLLM).mockResolvedValue(validDraftOutput);

    const res = await postDraft({
      purpose: "在宅勤務の日数の上限を変えるべきか、社員の意見を聞きたい",
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(validDraftOutput);

    // AI に渡した内容: 外させない指示・資料名と全文（登録順）・何を聞きたいか
    const [messages, jsonOutput] = vi.mocked(callLLM).mock.calls[0];
    expect(jsonOutput).toBe(true);
    const allContent = messages.map((m) => m.content).join("\n");
    expect(allContent).toContain(THEME_DRAFT_INSTRUCTION);
    expect(allContent).toContain("就業規則.md");
    expect(allContent).toContain(
      "在宅勤務は週2日まで認められています。申請は前日までに上長へ行います。"
    );
    expect(allContent).toContain("社員アンケート.txt");
    expect(allContent).toContain("在宅勤務を増やしたい人が6割でした。");
    expect(allContent.indexOf("就業規則.md")).toBeLessThan(
      allContent.indexOf("社員アンケート.txt")
    );
    expect(allContent).toContain(
      "在宅勤務の日数の上限を変えるべきか、社員の意見を聞きたい"
    );
  });

  test("「何を聞きたいか」がなくても下書きを作れる", async () => {
    givenDocument("就業規則.md", "在宅勤務は週2日まで認められています。", 0);
    vi.mocked(callLLM).mockResolvedValue(validDraftOutput);

    const res = await postDraft({});

    expect(res.status).toBe(200);
    expect(res.body).toEqual(validDraftOutput);
  });

  test("下書きの前後の空白を除き、重なったタグを1つにまとめて返す", async () => {
    givenDocument("就業規則.md", "在宅勤務は週2日まで認められています。", 0);
    vi.mocked(callLLM).mockResolvedValue({
      title: "  在宅勤務の制度の見直し\n",
      description: " 在宅勤務の日数について話し合います。 ",
      tags: [" 働き方", "働き方 ", "在宅勤務"],
    });

    const res = await postDraft();

    expect(res.body).toEqual({
      title: "在宅勤務の制度の見直し",
      description: "在宅勤務の日数について話し合います。",
      tags: ["働き方", "在宅勤務"],
    });
  });

  test.each([
    ["タイトルが空", { ...validDraftOutput, title: "  " }],
    ["説明がない", { title: validDraftOutput.title, tags: [] }],
    [
      "タグが6つある",
      {
        ...validDraftOutput,
        tags: ["働き方", "在宅勤務", "人事", "制度", "申請", "福利厚生"],
      },
    ],
    ["51文字のタグがある", { ...validDraftOutput, tags: ["あ".repeat(51)] }],
    ["タグに空の文字列がある", { ...validDraftOutput, tags: ["働き方", " "] }],
    ["タグが配列でない", { ...validDraftOutput, tags: "働き方" }],
  ])("AI の出力の%s場合は 502 を返す", async (_label, output) => {
    givenDocument("就業規則.md", "在宅勤務は週2日まで認められています。", 0);
    vi.mocked(callLLM).mockResolvedValue(output);

    const res = await postDraft();

    expect(res.status).toBe(502);
    expect(res.body.message).toEqual(expect.any(String));
  });

  test("AI の出力のタグがちょうど5つで50文字のタグを含む場合は、下書きを返す", async () => {
    givenDocument("就業規則.md", "在宅勤務は週2日まで認められています。", 0);
    const tags = ["働き方", "在宅勤務", "人事", "制度", "い".repeat(50)];
    vi.mocked(callLLM).mockResolvedValue({ ...validDraftOutput, tags });

    const res = await postDraft();

    expect(res.status).toBe(200);
    expect(res.body.tags).toEqual(tags);
  });

  test("AI の呼び出しに失敗したときは 502 を返す", async () => {
    givenDocument("就業規則.md", "在宅勤務は週2日まで認められています。", 0);
    vi.mocked(callLLM).mockRejectedValue(
      new Error("OpenRouter が応答しません")
    );

    const res = await postDraft();

    expect(res.status).toBe(502);
  });

  test("フォームに入力中のタイトル・説明・タグを AI に渡す", async () => {
    vi.mocked(callLLM).mockResolvedValue(validDraftOutput);

    const res = await postDraft({
      current: {
        title: "在宅勤務の見直し",
        description: "在宅勤務の日数について意見を集めます。",
        tags: ["人事", "働き方"],
      },
    });

    expect(res.status).toBe(200);
    const [messages] = vi.mocked(callLLM).mock.calls[0];
    const allContent = messages.map((m) => m.content).join("\n");
    expect(allContent).toContain("在宅勤務の見直し");
    expect(allContent).toContain("在宅勤務の日数について意見を集めます。");
    expect(allContent).toContain("人事");
    expect(allContent).toContain("働き方");
  });

  test.each(["無題のテーマ", "無題のテーマ 3"])(
    "仮のタイトル「%s」は、材料として AI に渡さない",
    async (title) => {
      vi.mocked(callLLM).mockResolvedValue(validDraftOutput);

      await postDraft({
        current: {
          title,
          description: "在宅勤務について話し合います。",
          tags: [],
        },
      });

      const [messages] = vi.mocked(callLLM).mock.calls[0];
      const allContent = messages.map((m) => m.content).join("\n");
      expect(allContent).not.toContain(title);
    }
  );

  test("参考資料がなくても、説明があれば下書きを作れる", async () => {
    vi.mocked(callLLM).mockResolvedValue(validDraftOutput);

    const res = await postDraft({
      current: {
        title: "無題のテーマ",
        description: "在宅勤務の日数について意見を集めます。",
        tags: [],
      },
    });

    expect(res.status).toBe(200);
  });

  test("参考資料がなくても、「参加者に聞きたいこと」があれば下書きを作れる", async () => {
    vi.mocked(callLLM).mockResolvedValue(validDraftOutput);

    const res = await postDraft({
      purpose: "在宅勤務の日数の上限を変えるべきか聞きたい",
    });

    expect(res.status).toBe(200);
  });

  test("参考資料・説明・「参加者に聞きたいこと」のどれもないときは 409 を返し、AI を呼ばない", async () => {
    // 前提: タイトルとタグはあるが、空白だけの説明と「参加者に聞きたいこと」しかない
    const res = await postDraft({
      current: { title: "在宅勤務の見直し", description: "  ", tags: ["人事"] },
      purpose: " ",
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toEqual(expect.any(String));
    expect(callLLM).not.toHaveBeenCalled();
  });

  test.each(["active", "closed", "archived"])(
    "ステータスが %s のテーマでも下書きを作れる",
    async (status) => {
      givenTheme("在宅勤務の制度の見直し", status, fixtures.themeId);
      givenDocument("就業規則.md", "在宅勤務は週2日まで認められています。", 0);
      vi.mocked(callLLM).mockResolvedValue(validDraftOutput);

      const res = await postDraft();

      expect(res.status).toBe(200);
      expect(res.body).toEqual(validDraftOutput);
    }
  );

  test.each([
    ["ない", undefined],
    ["タイトルが文字列でない", { title: 1, description: "", tags: [] }],
    ["説明が文字列でない", { title: "", description: null, tags: [] }],
    ["タグが文字列の配列でない", { title: "", description: "", tags: [1] }],
  ])(
    "フォームの内容（current）が%s場合は 400 を返し、AI を呼ばない",
    async (_label, current) => {
      givenDocument("就業規則.md", "在宅勤務は週2日まで認められています。", 0);

      const res = await postDraft({ current });

      expect(res.status).toBe(400);
      expect(callLLM).not.toHaveBeenCalled();
    }
  );

  test("テーマが見つからなければ 404 を返す", async () => {
    const res = await postDraft({}, fixtures.missingThemeId);

    expect(res.status).toBe(404);
  });

  test("テーマIDの形式が不正なら 400 を返す", async () => {
    const res = await postDraft({}, "not-an-object-id");

    expect(res.status).toBe(400);
  });

  test.each([
    ["文字列でない", 123],
    ["上限の文字数を超える", "あ".repeat(MAX_THEME_DRAFT_PURPOSE_CHARS + 1)],
  ])(
    "「何を聞きたいか」が%s場合は 400 を返し、AI を呼ばない",
    async (_label, purpose) => {
      givenDocument("就業規則.md", "在宅勤務は週2日まで認められています。", 0);

      const res = await postDraft({ purpose });

      expect(res.status).toBe(400);
      expect(callLLM).not.toHaveBeenCalled();
    }
  );

  test("「何を聞きたいか」がちょうど上限の文字数なら下書きを作れる", async () => {
    givenDocument("就業規則.md", "在宅勤務は週2日まで認められています。", 0);
    vi.mocked(callLLM).mockResolvedValue(validDraftOutput);

    const res = await postDraft({
      purpose: "あ".repeat(MAX_THEME_DRAFT_PURPOSE_CHARS),
    });

    expect(res.status).toBe(200);
  });

  test("管理者でなければ 403 を返し、AI を呼ばない", async () => {
    givenDocument("就業規則.md", "在宅勤務は週2日まで認められています。", 0);

    const res = await request(createApp())
      .post(`/api/themes/${fixtures.themeId}/draft`)
      .set("Authorization", editorAuth)
      .send({});

    expect(res.status).toBe(403);
    expect(callLLM).not.toHaveBeenCalled();
  });
});
