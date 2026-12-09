/**
 * openRouterKeyStatusService のテスト
 *
 * 目的: OpenRouter の GET /api/v1/key の応答から、APIキーの利用上限に達しているかを判定できることを検証する（issue #255）。
 * 前提: axios と apiKeyService はモックし、OpenRouter には実際に通信しない。
 */
import axios from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("axios", () => ({ default: { get: vi.fn() } }));
vi.mock("./apiKeyService.js", () => ({
  getOpenRouterApiKey: vi.fn(),
}));

import { getOpenRouterApiKey } from "./apiKeyService.js";
import { getOpenRouterCreditStatus } from "./openRouterKeyStatusService.js";

/** OpenRouter が返す GET /api/v1/key の応答本文を作る */
const keyResponse = (data: Record<string, unknown>) => ({
  data: { data },
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getOpenRouterApiKey).mockResolvedValue("sk-or-v1-いどばた本番用");
});

describe("getOpenRouterCreditStatus", () => {
  it("設定済みの APIキーで OpenRouter の GET /api/v1/key を呼ぶ", async () => {
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({ limit: 20, limit_remaining: 12.5 })
    );

    await getOpenRouterCreditStatus();

    // 検証: OpenRouter が受け取るリクエストの URL と認証ヘッダー
    expect(axios.get).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/key",
      expect.objectContaining({
        headers: { Authorization: "Bearer sk-or-v1-いどばた本番用" },
      })
    );
  });

  it("残りの上限が 0 なら、上限に達していると判定する", async () => {
    // 前提: 月 $20 の上限をちょうど使い切った
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({ limit: 20, limit_remaining: 0 })
    );

    await expect(getOpenRouterCreditStatus()).resolves.toEqual({
      creditLimitReached: true,
    });
  });

  it("残りの上限が負なら、上限に達していると判定する", async () => {
    // 前提: 最後のリクエストで上限を少し超えた
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({ limit: 20, limit_remaining: -0.03 })
    );

    await expect(getOpenRouterCreditStatus()).resolves.toEqual({
      creditLimitReached: true,
    });
  });

  it("残りの上限が正なら、上限に達していないと判定する", async () => {
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({ limit: 20, limit_remaining: 12.5 })
    );

    await expect(getOpenRouterCreditStatus()).resolves.toEqual({
      creditLimitReached: false,
    });
  });

  it("上限が設定されていない（limit が null）なら、上限に達していないと判定する", async () => {
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({ limit: null, limit_remaining: null })
    );

    await expect(getOpenRouterCreditStatus()).resolves.toEqual({
      creditLimitReached: false,
    });
  });

  it("応答に limit_remaining が数値でも null でもない場合は、判定せずエラーにする", async () => {
    // 前提: OpenRouter の応答の形が想定と違う
    vi.mocked(axios.get).mockResolvedValue(
      keyResponse({ limit: 20, limit_remaining: "残り12ドル" })
    );

    await expect(getOpenRouterCreditStatus()).rejects.toThrow();
  });
});
