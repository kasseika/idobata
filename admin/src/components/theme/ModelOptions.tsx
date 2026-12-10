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
 * 価格は OpenRouter のモデル一覧（2026-12-10 時点）による。
 * 注意: パイプラインの既定モデル（idea-discussion/backend/constants/pipelineStages.ts の
 *       defaultModel）は、既定値が「(カスタム)」と表示されないよう、プレビュー版でも一覧に残す。
 */
const AVAILABLE_MODELS: {
  group: string;
  models: { value: string; label: string }[];
}[] = [
  {
    group: "Google Gemini",
    models: [
      {
        value: "google/gemini-3.1-flash-lite",
        label: "Gemini 3.1 Flash Lite ($0.25/$1.50/M, 1Mctx)",
      },
      {
        value: "google/gemini-3.1-flash-lite-preview",
        label: "Gemini 3.1 Flash Lite プレビュー版 ($0.25/$1.50/M, 1Mctx)",
      },
      {
        value: "google/gemini-3.8-flash",
        label: "Gemini 3.8 Flash ($0.825/$4.125/M, 1Mctx)",
      },
      {
        value: "google/gemini-4-hydrogen",
        label: "Gemini 4 Hydrogen ($1.50/$7.50/M, 1Mctx)",
      },
      {
        value: "google/gemini-3.1-pro-preview",
        label: "Gemini 3.1 Pro プレビュー版 ($2/$12/M, 1Mctx)",
      },
    ],
  },
  {
    group: "Anthropic Claude",
    models: [
      {
        value: "anthropic/claude-haiku-5.5",
        label: "Claude Haiku 5.5 ($0.10/$0.50/M, 1Mctx)",
      },
      {
        value: "anthropic/claude-sonnet-5.5",
        label: "Claude Sonnet 5.5 ($2/$10/M, 1Mctx)",
      },
      {
        value: "anthropic/claude-sonnet-4.6",
        label: "Claude Sonnet 4.6 ($3/$15/M, 1Mctx)",
      },
      {
        value: "anthropic/claude-opus-5.5",
        label: "Claude Opus 5.5 ($4/$20/M, 1Mctx)",
      },
    ],
  },
  {
    group: "OpenAI",
    models: [
      {
        value: "openai/gpt-6-luna",
        label: "GPT-6 Luna ($0.10/$0.50/M, 1Mctx)",
      },
      {
        value: "openai/gpt-6.1-terra",
        label: "GPT-6.1 Terra ($1/$5/M, 1Mctx)",
      },
      {
        value: "openai/gpt-6.2-sol",
        label: "GPT-6.2 Sol ($2/$10/M, 1Mctx)",
      },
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
