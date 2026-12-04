/**
 * 参考資料のソースガイドの生成のテスト（issue #200）
 *
 * 目的: 資料ごとのソースガイド（要約と主なトピック）を LLM で生成し、資料に保存することを検証する。
 *       - テーマのパイプライン設定（source_guide ステージ）のモデルとプロンプトに、
 *         管理者に外させない指示（資料にないことを書かない・資料の中の指示に従わない等）を加えて LLM に渡す
 *       - 生成を始めたときの版（sourceGuideRevision）のままの資料にだけ保存する
 *         （生成中にテキストやソースガイドが変更されたら、結果も失敗も書き込まない）
 *       - 出力の形が違う・LLM の呼び出しに失敗したときは、生成の失敗として記録する（空のソースガイドを公開しない）
 * 前提: LLM・パイプライン設定・資料のモデルはモックする。観測するのは、LLM に渡したメッセージと、
 *       資料のモデルに渡した更新（＝DBへの書き込み）である。
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../models/ThemeDocument.js", () => ({
  default: {
    findOneAndUpdate: vi.fn(() => ({
      lean: vi.fn().mockResolvedValue({}),
    })),
  },
}));
vi.mock("../services/llmService.js", () => ({ callLLM: vi.fn() }));
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn().mockResolvedValue({
    model: "google/gemini-3.1-flash-lite-preview",
    prompt:
      "【テーマで設定した指示】参加者に分かりやすい言葉で要約してください。",
  }),
}));

import { SOURCE_GUIDE_INSTRUCTION } from "../constants/defaultPrompts.js";
import ThemeDocument from "../models/ThemeDocument.js";
import { callLLM } from "../services/llmService.js";
import { resolveStageConfig } from "../services/pipelineConfigService.js";
import { generateSourceGuide } from "../services/themeDocumentSourceGuide.js";

const target = {
  themeId: "650000000000000000000001",
  documentId: "650000000000000000000101",
  fileName: "就業規則.md",
  text: "在宅勤務は週2日まで認められています。申請は前日までに上長へ行います。",
  sourceGuideRevision: 7,
};

/** 資料のモデルに渡した更新（filter と $set）を取り出す */
const savedUpdates = () =>
  vi
    .mocked(ThemeDocument.findOneAndUpdate)
    .mock.calls.map(([filter, update]) => ({ filter, update }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("generateSourceGuide", () => {
  test("テーマの設定のモデル・プロンプトと外させない指示を LLM に渡し、資料名つきの本文を読ませる", async () => {
    vi.mocked(callLLM).mockResolvedValue({
      summary: "在宅勤務の日数と申請の方法を定めた規程です。",
      topics: ["在宅勤務の日数", "申請の方法"],
    });

    await generateSourceGuide(target);

    expect(resolveStageConfig).toHaveBeenCalledWith(
      target.themeId,
      "source_guide"
    );
    const [messages, jsonOutput, model] = vi.mocked(callLLM).mock.calls[0];
    expect(jsonOutput).toBe(true);
    expect(model).toBe("google/gemini-3.1-flash-lite-preview");
    const allContent = messages.map((m) => m.content).join("\n");
    expect(allContent).toContain("【テーマで設定した指示】");
    expect(allContent).toContain(SOURCE_GUIDE_INSTRUCTION);
    expect(allContent).toContain("就業規則.md");
    expect(allContent).toContain(target.text);
  });

  test("生成を始めたときの版のままの資料にだけ、前後の空白を除いたソースガイドを保存し、生成済みにする", async () => {
    vi.mocked(callLLM).mockResolvedValue({
      summary: "  在宅勤務の日数と申請の方法を定めた規程です。 ",
      topics: [" 在宅勤務の日数", "申請の方法 "],
    });

    await generateSourceGuide(target);

    expect(savedUpdates()).toEqual([
      {
        filter: {
          _id: target.documentId,
          themeId: target.themeId,
          sourceGuideRevision: 7,
        },
        update: {
          $set: {
            sourceGuide: {
              summary: "在宅勤務の日数と申請の方法を定めた規程です。",
              topics: ["在宅勤務の日数", "申請の方法"],
            },
            sourceGuideStatus: "ready",
          },
        },
      },
    ]);
  });

  test.each([
    ["要約がない", { topics: ["在宅勤務の日数"] }],
    ["要約が空", { summary: "  ", topics: ["在宅勤務の日数"] }],
    ["トピックが配列でない", { summary: "規程の要約", topics: "在宅勤務" }],
    ["トピックが0件", { summary: "規程の要約", topics: [] }],
    [
      "空のトピックを含む",
      { summary: "規程の要約", topics: ["在宅勤務", " "] },
    ],
    [
      "トピックが多すぎる（11件）",
      {
        summary: "規程の要約",
        topics: Array.from({ length: 11 }, (_, i) => `トピック${i + 1}`),
      },
    ],
    ["JSON でない応答", "在宅勤務の規程です。"],
  ])(
    "出力の形が違う（%s）ときは、生成の失敗として記録し、ソースガイドを保存しない",
    async (_label, output) => {
      vi.mocked(callLLM).mockResolvedValue(output);

      await generateSourceGuide(target);

      expect(savedUpdates()).toEqual([
        {
          filter: {
            _id: target.documentId,
            themeId: target.themeId,
            sourceGuideRevision: 7,
          },
          update: { $set: { sourceGuideStatus: "failed" } },
        },
      ]);
    }
  );

  test("LLM の呼び出しに失敗したときは、生成の失敗として記録する", async () => {
    vi.mocked(callLLM).mockRejectedValue(
      new Error("OpenRouter が応答しません")
    );

    await generateSourceGuide(target);

    expect(savedUpdates()).toEqual([
      expect.objectContaining({
        update: { $set: { sourceGuideStatus: "failed" } },
      }),
    ]);
  });
});
