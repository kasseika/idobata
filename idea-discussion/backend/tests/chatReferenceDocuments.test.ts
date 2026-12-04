/**
 * チャットAIへの参考資料の受け渡しのテスト（issue #200）
 *
 * 目的: テーマに登録された参考資料の全文が、チャットAIに渡ることを検証する。
 *       - 資料は、テーマのシステムプロンプトの直後に、資料の使い方の指示と一緒に渡す
 *         （ターンごとに変わる参考意見より前に置き、プロンプトの先頭部分を固定するため）
 *       - 資料が登録されていないテーマでは、資料のメッセージも指示も渡さない
 *       - 資料は参加者の意見ではないため、最小寄与人数 k が有効なテーマでも渡す
 *       - 別のテーマの資料は渡さない
 * 前提: 観測するのは、モックした LLM（callLLM）が受け取るメッセージの並びと内容である。
 */
import type { Request, Response } from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";

const ids = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  otherThemeId: "650000000000000000000002",
  threadId: "650000000000000000000099",
  userId: "uuid-人事部の田中さんの端末",
}));

/** 登録済みの参考資料（themeId で絞り込まれる前の、全テーマ分） */
const storedDocuments = vi.hoisted(
  () => [] as { themeId: string; fileName: string; text: string }[]
);

vi.mock("../models/ChatThread.js", () => ({
  default: { findById: vi.fn() },
}));
vi.mock("../models/Theme.js", () => ({ default: { findById: vi.fn() } }));
vi.mock("../models/SharpQuestion.js", () => ({
  default: { findById: vi.fn(), find: vi.fn() },
}));
vi.mock("../models/QuestionLink.js", () => ({
  default: { aggregate: vi.fn().mockResolvedValue([]) },
}));
vi.mock("../models/ThemeDocument.js", () => ({
  default: {
    find: vi.fn((filter: { themeId: string }) => ({
      sort: () => ({
        lean: async () =>
          storedDocuments.filter((doc) => doc.themeId === filter.themeId),
      }),
    })),
  },
}));
vi.mock("../services/llmService.js", () => ({
  callLLM: vi.fn().mockResolvedValue("お話を聞かせてください。"),
}));
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn().mockResolvedValue({
    model: "openai/gpt-5.4-mini",
    prompt: "あなたは対話の聞き手です。",
  }),
}));
vi.mock("../workers/extractionWorker.js", () => ({
  processExtraction: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../services/minContributorsService.js", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("../services/minContributorsService.js")
    >();
  return {
    ...original,
    selectVisibleQuestions: vi.fn(async (questions: unknown[]) => ({
      visibleQuestions: questions,
      hiddenCount: 0,
    })),
  };
});

import { REFERENCE_DOCUMENTS_INSTRUCTION } from "../constants/defaultPrompts.js";
import { handleNewMessageByTheme } from "../controllers/chatController.js";
import ChatThread from "../models/ChatThread.js";
import SharpQuestion from "../models/SharpQuestion.js";
import Theme from "../models/Theme.js";
import { callLLM } from "../services/llmService.js";

const WORK_RULES_TEXT = "在宅勤務は週2日まで認められています。";
const HISTORY_TEXT =
  "昨年度は予算の都合で、在宅勤務手当の導入が見送られました。";
const OTHER_THEME_TEXT = "社員食堂のメニューは月ごとに見直しています。";

/** テーマのモック（k の有無を切り替える） */
const mockTheme = (minContributors: number | null) => {
  (Theme.findById as ReturnType<typeof vi.fn>).mockReturnValue({
    select: () => ({
      lean: vi.fn().mockResolvedValue({ _id: ids.themeId, minContributors }),
    }),
  });
};

/** チャットのメッセージを送り、LLM が受け取ったメッセージの並びを返す */
const sendMessage = async () => {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  await handleNewMessageByTheme(
    {
      params: { themeId: ids.themeId },
      body: {
        userId: ids.userId,
        threadId: ids.threadId,
        message: "在宅勤務の日数を増やしてほしいです",
      },
    } as unknown as Request,
    res as unknown as Response
  );
  expect(res.status).toHaveBeenCalledWith(200);
  return (callLLM as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
    role: string;
    content: string;
  }[];
};

beforeEach(() => {
  vi.clearAllMocks();
  storedDocuments.length = 0;
  (ChatThread.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
    _id: ids.threadId,
    themeId: { toString: () => ids.themeId },
    userId: ids.userId,
    messages: [] as { role: string; content: string }[],
    save: vi.fn().mockResolvedValue(undefined),
  });
  // テーマ全体の参考意見として、重要論点が1件ある
  (SharpQuestion.find as ReturnType<typeof vi.fn>).mockReturnValue({
    lean: vi.fn().mockResolvedValue([
      {
        _id: "650000000000000000000101",
        themeId: ids.themeId,
        questionText: "柔軟な働き方をどう広げるか？",
      },
    ]),
  });
});

describe("参考資料が登録されているテーマ", () => {
  beforeEach(() => {
    storedDocuments.push(
      { themeId: ids.themeId, fileName: "就業規則.md", text: WORK_RULES_TEXT },
      {
        themeId: ids.themeId,
        fileName: "昨年度の経緯.pdf",
        text: HISTORY_TEXT,
      },
      {
        themeId: ids.otherThemeId,
        fileName: "食堂の運営方針.md",
        text: OTHER_THEME_TEXT,
      }
    );
  });

  test("システムプロンプトの直後に、資料の使い方の指示と、資料名つきの全文を渡す", async () => {
    mockTheme(null);

    const messages = await sendMessage();

    expect(messages[0]).toEqual({
      role: "system",
      content: "あなたは対話の聞き手です。",
    });
    expect(messages[1].role).toBe("system");
    expect(messages[1].content).toContain(REFERENCE_DOCUMENTS_INSTRUCTION);
    expect(messages[1].content).toContain("就業規則.md");
    expect(messages[1].content).toContain(WORK_RULES_TEXT);
    expect(messages[1].content).toContain("昨年度の経緯.pdf");
    expect(messages[1].content).toContain(HISTORY_TEXT);
    // 重要論点などの参考意見は、資料より後に渡す
    expect(messages[2].content).toContain("柔軟な働き方をどう広げるか？");
  });

  test("別のテーマの資料は渡さない", async () => {
    mockTheme(null);

    const messages = await sendMessage();

    const allContent = messages.map((m) => m.content).join("\n");
    expect(allContent).not.toContain(OTHER_THEME_TEXT);
    expect(allContent).not.toContain("食堂の運営方針.md");
  });

  test("最小寄与人数 k が有効なテーマでも、資料は渡す", async () => {
    mockTheme(5);

    const messages = await sendMessage();

    expect(messages[1].content).toContain(WORK_RULES_TEXT);
  });
});

describe("参考資料が登録されていないテーマ", () => {
  test("資料のメッセージも資料の使い方の指示も渡さない", async () => {
    mockTheme(null);

    const messages = await sendMessage();

    const allContent = messages.map((m) => m.content).join("\n");
    expect(allContent).not.toContain(REFERENCE_DOCUMENTS_INSTRUCTION);
    // システムプロンプトの次は、重要論点などの参考意見になる
    expect(messages[1].content).toContain("柔軟な働き方をどう広げるか？");
  });
});
