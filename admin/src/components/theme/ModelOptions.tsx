/**
 * AIパイプラインで選べるモデルの選択肢
 *
 * OpenRouter 経由で利用できるモデルを、プロバイダーごとに <optgroup> にまとめて表示する。
 * ステージ別の設定欄と緊急修正のモーダルの両方で、同じ選択肢を使う。
 *
 * 注意: 選択中のモデルが一覧にない場合（非推奨になったモデル等）は、設定を失わないよう
 *       そのモデルを「(カスタム)」として先頭に加える。
 */
import React from "react";
import type { FC } from "react";

/**
 * OpenRouter 経由で利用可能なモデル一覧
 * 価格表記: $入力/$出力 per million tokens / ctx: コンテキストウィンドウサイズ
 */
const AVAILABLE_MODELS: {
  group: string;
  models: { value: string; label: string }[];
}[] = [
  {
    group: "Google Gemini",
    models: [
      {
        value: "google/gemini-3.1-flash-lite-preview",
        label: "Gemini 3.1 Flash Lite ($0.25/$1.50/M, 1Mctx)",
      },
      {
        value: "google/gemini-3-flash-preview",
        label: "Gemini 3 Flash ($0.50/$3/M, 1Mctx)",
      },
      {
        value: "google/gemini-3.1-pro-preview",
        label: "Gemini 3.1 Pro ($2/$12/M, 1Mctx)",
      },
    ],
  },
  {
    group: "Anthropic Claude",
    models: [
      {
        value: "anthropic/claude-sonnet-4.6",
        label: "Claude Sonnet 4.6 ($3/$15/M, 1Mctx)",
      },
      {
        value: "anthropic/claude-opus-4.6",
        label: "Claude Opus 4.6 ($5/$25/M, 1Mctx)",
      },
    ],
  },
  {
    group: "OpenAI",
    models: [
      {
        value: "openai/gpt-5.4-mini",
        label: "GPT-5.4 Mini ($0.75/$4.50/M, 400Kctx)",
      },
      { value: "openai/gpt-5.4", label: "GPT-5.4 ($2.50/$15/M, 1Mctx)" },
    ],
  },
];

/** 指定したモデルIDが AVAILABLE_MODELS に含まれているか判定する */
const isKnownModel = (modelId: string): boolean =>
  AVAILABLE_MODELS.some((group) =>
    group.models.some((m) => m.value === modelId)
  );

interface ModelOptionsProps {
  /** 選択中のモデルID。一覧にない場合は「(カスタム)」として先頭に加える */
  currentModel: string;
}

/** <select> の中に置くモデルの選択肢 */
const ModelOptions: FC<ModelOptionsProps> = ({ currentModel }) => (
  <>
    {currentModel && !isKnownModel(currentModel) && (
      <option value={currentModel}>{currentModel} (カスタム)</option>
    )}
    {AVAILABLE_MODELS.map((group) => (
      <optgroup key={group.group} label={group.group}>
        {group.models.map((m) => (
          <option key={m.value} value={m.value}>
            {m.label}
          </option>
        ))}
      </optgroup>
    ))}
  </>
);

export default ModelOptions;
