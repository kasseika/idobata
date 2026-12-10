/**
 * 検証中の OpenRouter 呼び出しの記録
 *
 * 目的: 候補モデルの比較（issue #268）で、LLM 呼び出しごとのトークン数・費用・所要時間を記録する。
 *       あわせて、検証対象外のステージの呼び出しを外部へ送らずに止める。
 * 仕組み: fetch を包んだ関数を返す。評価スクリプトは openai パッケージに fetch を使わせ
 *       （`openai/shims/web`）、globalThis.fetch をこの関数に差し替える。
 *       本体の llmService.ts は変更しない。
 * 注意: - 費用は OpenRouter の usage accounting（リクエストの usage.include）で応答に含めてもらう。
 *         応答に費用がなければ null を記録し、価格表からの推定値で埋めない。
 *       - BLOCKED_MODEL は実在しないモデル ID である。評価用テーマの「検証対象外のステージ」に
 *         このモデルを設定しておくと、ワーカーが副作用として起こす LLM 呼び出し
 *         （例: 重要論点生成のあとのリンキング）を、費用をかけずに止められる。
 */

/** 検証対象外のステージに設定する、送信を止めるためのモデル ID */
export const BLOCKED_MODEL = "model-eval/blocked";

/** OpenRouter の chat completions のパス */
const CHAT_COMPLETIONS_PATH = "/chat/completions";

/** 1回の LLM 呼び出しの記録 */
export interface LlmCallRecord {
  /** 呼び出し時点のラベル（例: "report/google-gemini-4-hydrogen"） */
  label: string;
  model: string;
  status: "ok" | "error" | "blocked";
  /** エラー応答の HTTP ステータス（ok / blocked では null） */
  httpStatus: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  /** 応答の usage.cost（米ドル）。応答に含まれなければ null */
  costUsd: number | null;
  durationMs: number;
}

/** OpenRouter の応答の usage のうち、記録に使う部分 */
interface OpenRouterUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  cost?: number;
}

/**
 * 呼び出しを記録する fetch を作る
 *
 * @param baseFetch - 実際に通信する fetch（テストでは偽物を渡す）
 * @returns fetch（globalThis.fetch に差し替える）、記録の配列、ラベルを切り替える関数
 */
export function createLlmCallRecorder(baseFetch: typeof fetch) {
  const records: LlmCallRecord[] = [];
  let label = "";

  const recordingFetch: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (
      !url.endsWith(CHAT_COMPLETIONS_PATH) ||
      typeof init?.body !== "string"
    ) {
      return baseFetch(input, init);
    }

    const body: { model: string } & Record<string, unknown> = JSON.parse(
      init.body
    );
    const startedAt = Date.now();
    const baseRecord = {
      label,
      model: body.model,
      promptTokens: null,
      completionTokens: null,
      costUsd: null,
    };

    if (body.model === BLOCKED_MODEL) {
      records.push({
        ...baseRecord,
        status: "blocked",
        httpStatus: null,
        durationMs: 0,
      });
      return new Response(
        JSON.stringify({
          error: { message: "検証対象外のステージの呼び出しを止めました" },
        }),
        { status: 400, headers: { "content-type": "application/json" } }
      );
    }

    // 本文を書き換えると長さが変わるため、元の content-length は外して fetch に計算させる
    const headers = new Headers(init.headers);
    headers.delete("content-length");
    let response: Response;
    try {
      response = await baseFetch(input, {
        ...init,
        headers,
        body: JSON.stringify({ ...body, usage: { include: true } }),
      });
    } catch (error) {
      // 通信そのものの失敗も記録に残し、呼び出し元（openai パッケージ）には同じ例外を返す
      records.push({
        ...baseRecord,
        status: "error",
        httpStatus: null,
        durationMs: Date.now() - startedAt,
      });
      throw error;
    }
    const durationMs = Date.now() - startedAt;

    if (!response.ok) {
      records.push({
        ...baseRecord,
        status: "error",
        httpStatus: response.status,
        durationMs,
      });
      return response;
    }

    // 応答本文は openai パッケージも読むため、複製を読む
    const payload: { usage?: OpenRouterUsage } = await response.clone().json();
    records.push({
      ...baseRecord,
      status: "ok",
      httpStatus: null,
      promptTokens: payload.usage?.prompt_tokens ?? null,
      completionTokens: payload.usage?.completion_tokens ?? null,
      costUsd: payload.usage?.cost ?? null,
      durationMs,
    });
    return response;
  };

  return {
    fetch: recordingFetch,
    records,
    /** 以降の呼び出しに付けるラベルを切り替える */
    setLabel(nextLabel: string) {
      label = nextLabel;
    },
  };
}
