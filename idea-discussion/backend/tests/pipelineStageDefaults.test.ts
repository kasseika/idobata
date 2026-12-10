/**
 * パイプラインの既定モデルのテスト
 *
 * 目的: 既定モデルに、提供が終わりうるプレビュー版を使わないことを確かめる（issue #268）。
 *       ステージを個別に設定していないテーマは既定モデルを使うため、
 *       プレビュー版の提供が終わると、そのテーマの AI 処理がすべて失敗する。
 */
import { describe, expect, it } from "vitest";
import { PIPELINE_STAGES } from "../constants/pipelineStages.js";
import { THEME_DRAFT_MODEL } from "../constants/themeDraft.js";

/** OpenRouter のプレビュー版のモデル ID の末尾 */
const PREVIEW_SUFFIX = "-preview";

describe("パイプラインの既定モデル", () => {
  it.each(PIPELINE_STAGES.map((stage) => [stage.id, stage.defaultModel]))(
    "%s の既定モデル（%s）はプレビュー版ではない",
    (_stageId, defaultModel) => {
      expect(defaultModel.endsWith(PREVIEW_SUFFIX)).toBe(false);
    }
  );

  it("テーマの下書きを作るモデルはプレビュー版ではない", () => {
    expect(THEME_DRAFT_MODEL.endsWith(PREVIEW_SUFFIX)).toBe(false);
  });
});
