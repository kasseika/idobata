/**
 * LLM サービス
 *
 * 目的: OpenRouter API 経由で LLM を呼び出す共通関数を提供する。
 *       JSON 出力モードをサポートし、コードブロック内の JSON も自動パースする。
 * 注意: dotenv は server.ts で読み込まれるため、ここでの再読み込みは上書き用。
 *       APIキーはDB（SystemConfig）優先・環境変数フォールバックで動的取得する。
 *       モジュールレベルでの固定クライアントは使用しない。
 */

import dotenv from "dotenv";
import OpenAI from "openai";
import type {
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions.js";
import { getOpenRouterApiKey } from "./apiKeyService.js";
import {
  LlmCreditLimitExceededError,
  isCreditLimitError,
} from "./llmErrors.js";

// dotenv is loaded in server.js, no need to load it again here.

dotenv.config({ override: true }); // Load environment variables from .env file

/** LLM へ渡すメッセージの型 */
export interface LLMMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

/** LLM に従わせる出力の JSON Schema */
export interface LLMJsonSchema {
  /** スキーマの名前（英数字・アンダースコア・ハイフン） */
  name: string;
  /** JSON Schema 本体 */
  schema: Record<string, unknown>;
}

/** callLLM の追加の指定 */
export interface LLMCallOptions {
  /** 指定すると、このスキーマに従う出力（structured output）を要求する */
  jsonSchema?: LLMJsonSchema;
}

/**
 * OpenRouter に送るチャット補完のリクエスト
 *
 * provider は OpenRouter 独自のフィールドで、OpenAI SDK の型にはないため加えている。
 */
type OpenRouterChatCompletionParams = ChatCompletionCreateParamsNonStreaming & {
  provider?: { require_parameters: boolean };
};

/**
 * 出力形式に関するリクエストのフィールドを組み立てる
 *
 * - jsonSchema あり: スキーマに厳密に従う出力を要求し、スキーマ指定に対応するプロバイダーだけに送る
 * - JSON 出力のみ: JSON オブジェクトの出力を要求する
 * - どちらもなし: 何も加えない（テキスト出力）
 */
const outputFormatParams = (
  useJsonOutput: boolean,
  jsonSchema: LLMJsonSchema | undefined
): Partial<OpenRouterChatCompletionParams> => {
  if (jsonSchema) {
    return {
      response_format: {
        type: "json_schema",
        json_schema: {
          name: jsonSchema.name,
          strict: true,
          schema: jsonSchema.schema,
        },
      },
      provider: { require_parameters: true },
    };
  }
  return useJsonOutput ? { response_format: { type: "json_object" } } : {};
};

/**
 * OpenRouter API 経由で LLM を呼び出す
 * @param messages - メッセージオブジェクトの配列（role と content を持つ）
 * @param jsonOutput - JSON 出力を要求するかどうか
 * @param model - 使用するモデル ID（デフォルト: google/gemini-3.1-flash-lite-preview）
 * @param options - jsonSchema を渡すと、そのスキーマに従う出力（structured output）を要求する
 * @returns jsonOutput=true の場合はパース済みオブジェクト、それ以外は文字列
 * @throws jsonSchema を渡したのに jsonOutput が false の場合（LLM は呼ばない）
 * 注意: jsonSchema を渡すと、スキーマ指定に対応するプロバイダーだけに送る（require_parameters）。
 *       対応しないプロバイダーに回ると、スキーマが黙って無視されるため。
 *       対応するプロバイダーがないモデルでは、OpenRouter がエラーを返す。
 *       スキーマの守られ方はプロバイダーによって異なるため、呼び出し元は応答を検証すること。
 */
async function callLLM(
  messages: LLMMessage[],
  jsonOutput = false,
  model = "google/gemini-3.1-flash-lite-preview",
  options: LLMCallOptions = {}
): Promise<string | object> {
  const useJsonOutput = jsonOutput;
  const { jsonSchema } = options;
  if (jsonSchema && !useJsonOutput) {
    throw new Error(
      "jsonSchema を指定する場合は、jsonOutput を true にしてください。"
    );
  }
  if (useJsonOutput) {
    // Ensure the last message prompts for JSON output explicitly
    if (messages.length > 0 && messages[messages.length - 1].role === "user") {
      messages[messages.length - 1].content +=
        "\n\nPlease respond ONLY in JSON format.";
    }
  }

  const requestParams: OpenRouterChatCompletionParams = {
    model,
    messages: messages as ChatCompletionMessageParam[],
    ...outputFormatParams(useJsonOutput, jsonSchema),
  };
  console.log(
    "Calling LLM with options:",
    JSON.stringify(requestParams, null, 2)
  ); // Log request details

  // APIキーをDB優先・環境変数フォールバックで動的取得する
  const apiKey = await getOpenRouterApiKey();
  const openai = new OpenAI({
    baseURL: "https://openrouter.ai/api/v1",
    apiKey,
  });

  try {
    const completion = await openai.chat.completions.create(requestParams);
    console.log("LLM Response:", JSON.stringify(completion, null, 2)); // Log full response
    const content = completion.choices[0].message?.content;

    if (!content) {
      console.error("LLM returned empty content.");
      throw new Error("LLM returned empty content.");
    }

    if (jsonOutput) {
      try {
        let jsonString = content;

        // First attempt: Check for ```json ... ``` blocks
        const jsonMatch = content.match(/```json\s*([\s\S]*?)\s*```/);
        if (jsonMatch) {
          jsonString = jsonMatch[1];
          console.log("Found JSON in ```json``` block");
        } else {
          // Second attempt: Check for general ``` ... ``` blocks
          const codeBlockMatch = content.match(/```\s*([\s\S]*?)\s*```/);
          if (codeBlockMatch) {
            jsonString = codeBlockMatch[1];
            console.log("Found JSON in general ``` code block");
          }
        }

        // Try to parse the extracted or raw content
        return JSON.parse(jsonString);
      } catch (e) {
        console.error("Failed to parse LLM JSON response:", content, e);
        // Return the raw content if JSON parsing fails, maybe it's just text
        // Or throw a specific error if JSON is strictly required
        throw new Error(
          `LLM did not return valid JSON. Raw response: ${content}`
        );
      }
    }
    return content;
  } catch (error) {
    console.error("Error calling OpenRouter:", error);
    // 利用上限への到達は、呼び出し元が利用者向けの案内に切り替えられるよう専用のエラーにする
    if (isCreditLimitError(error)) {
      throw new LlmCreditLimitExceededError({ cause: error });
    }
    throw error;
  }
}

// Simple test function
async function testLLM(model?: string): Promise<string | object | undefined> {
  console.log("Testing LLM connection...");
  try {
    const response = await callLLM(
      [{ role: "user", content: "Hello!" }],
      false,
      model
    );
    console.log(`LLM Test Response (${model || "default model"}):`);
    console.log(response);
    return response;
  } catch (error) {
    console.error("LLM Test Failed:", error);
    throw error;
  }
}

// List of available models that work well with OpenRouter
const RECOMMENDED_MODELS: Record<string, string> = {
  "gemini-flash-lite": "google/gemini-3.1-flash-lite-preview",
  "gemini-flash": "google/gemini-3-flash-preview",
  "gemini-pro": "google/gemini-3.1-pro-preview",
  "claude-sonnet": "anthropic/claude-sonnet-4.6",
  "claude-opus": "anthropic/claude-opus-4.6",
  "gpt-5-mini": "openai/gpt-5.4-mini",
  "gpt-5": "openai/gpt-5.4",
};

export { callLLM, testLLM, RECOMMENDED_MODELS };
