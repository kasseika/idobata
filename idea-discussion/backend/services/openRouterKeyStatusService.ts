/**
 * OpenRouter の APIキーの状態取得サービス
 *
 * 目的: OpenRouter の GET /api/v1/key を呼び、設定済みの APIキーが利用上限（Credit Limit）に
 *       達しているかを判定する。管理画面のバナー表示に使う。
 * 注意: GET /api/v1/key は通常の APIキーで呼べる（管理キーは不要）。
 *       応答の limit / limit_remaining は USD 建てで、上限が未設定なら null になる。
 *       参考: https://openrouter.ai/docs/api/api-reference/api-keys/get-current-api-key
 */
import axios from "axios";
import { getOpenRouterApiKey } from "./apiKeyService.js";

/** 呼び出しに使っている APIキー自身の情報を返す OpenRouter のエンドポイント */
const OPENROUTER_KEY_ENDPOINT = "https://openrouter.ai/api/v1/key";

/** OpenRouter への問い合わせのタイムアウト（ミリ秒） */
const OPENROUTER_KEY_TIMEOUT_MS = 10_000;

/** APIキーの利用上限の状態 */
export interface OpenRouterCreditStatus {
  /** 利用上限が設定されており、残りが 0 以下なら true */
  creditLimitReached: boolean;
}

/**
 * 値が数値または null かを判定する
 * @param value - OpenRouter の応答から取り出した値
 */
function isNumberOrNull(value: unknown): value is number | null {
  return value === null || typeof value === "number";
}

/**
 * OpenRouter の応答本文から、残りの利用上限（USD）を取り出す
 * @param body - GET /api/v1/key の応答本文
 * @returns 残りの利用上限。上限が未設定なら null
 * @throws 応答の形が想定と違う場合
 */
function parseLimitRemaining(body: unknown): number | null {
  if (
    typeof body === "object" &&
    body !== null &&
    "data" in body &&
    typeof body.data === "object" &&
    body.data !== null &&
    "limit_remaining" in body.data &&
    isNumberOrNull(body.data.limit_remaining)
  ) {
    return body.data.limit_remaining;
  }
  throw new Error(
    "OpenRouter の GET /api/v1/key の応答に limit_remaining（数値または null）がありません。"
  );
}

/**
 * 設定済みの OpenRouter APIキーが利用上限に達しているかを取得する
 * @returns 利用上限の状態
 * @throws APIキーが未設定・OpenRouter への通信に失敗・応答の形が想定と違う場合
 */
export async function getOpenRouterCreditStatus(): Promise<OpenRouterCreditStatus> {
  const apiKey = await getOpenRouterApiKey();
  const response = await axios.get(OPENROUTER_KEY_ENDPOINT, {
    headers: { Authorization: `Bearer ${apiKey}` },
    timeout: OPENROUTER_KEY_TIMEOUT_MS,
  });
  const limitRemaining = parseLimitRemaining(response.data);
  // 上限が未設定（null）なら、上限に達することはない
  return {
    creditLimitReached: limitRemaining !== null && limitRemaining <= 0,
  };
}
