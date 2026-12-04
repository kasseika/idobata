/**
 * テーマ編集ページの「AIパイプライン」タブ（ThemePipelinePanel）のテスト
 *
 * 目的: AIパイプラインの設定を、テーマの他の設定とは別に保存・修正できることを検証する。
 *       - 下書きのテーマでは、ステージのプロンプトを変えて保存でき、送るのはパイプライン設定だけである
 *       - 保存に失敗したときは、エラーを表示する
 *       - 公開中のテーマでは通常の編集と保存はできず、緊急修正で変更できる
 *       - 既定値の読み込みに失敗したときは、エラーを表示する
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type { PipelineStageDefault, Theme } from "../../services/api/types";
import ThemePipelinePanel from "./ThemePipelinePanel";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getPipelineDefaults: vi.fn(),
    updateTheme: vi.fn(),
    emergencyUpdatePipelineConfig: vi.fn(),
  },
}));

/** 意見の抽出を行うステージの既定値 */
const extractionStage: PipelineStageDefault = {
  id: "extraction",
  name: "意見の抽出",
  description: "会話から課題と解決策を抜き出します",
  defaultModel: "google/gemini-3-flash-preview",
  defaultPrompt: "会話から課題と解決策を抜き出してください。",
  order: 1,
};

/** 下書きのテーマ。AIパイプラインを自由に編集できる */
const draftTheme: Theme = {
  _id: "650000000000000000000001",
  title: "働き方の見直し",
  description: "これからの働き方について意見を集めます。",
  status: "draft",
};

/** 公開中のテーマ。AIパイプラインは緊急修正でだけ変更できる */
const activeTheme: Theme = { ...draftTheme, status: "active" };

const revisedPrompt = "会話から課題と解決策を漏れなく抜き出してください。";

/** 抽出ステージの設定欄を開き、プロンプト欄を返す */
const openExtractionStage = async (
  user: ReturnType<typeof userEvent.setup>
) => {
  await user.click(await screen.findByRole("button", { name: /意見の抽出/ }));
  return screen.getByLabelText("プロンプト");
};

beforeEach(() => {
  vi.mocked(apiClient.getPipelineDefaults).mockResolvedValue(
    ok({ stages: [extractionStage] })
  );
});

describe("ThemePipelinePanel", () => {
  test("下書きのテーマでは、プロンプトを変えて保存でき、パイプライン設定だけを送る", async () => {
    // 前提: 下書きのテーマで、抽出ステージのプロンプトを書き換える
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(
      ok({
        ...draftTheme,
        pipelineConfig: { extraction: { prompt: revisedPrompt } },
      })
    );
    render(<ThemePipelinePanel theme={draftTheme} />);

    const promptInput = await openExtractionStage(user);
    await user.clear(promptInput);
    await user.type(promptInput, revisedPrompt);
    await user.click(
      screen.getByRole("button", { name: "AIパイプラインを保存" })
    );

    // 検証: 既定値と違うプロンプトだけを送り、タイトルなど他の設定は送らない
    expect(apiClient.updateTheme).toHaveBeenCalledWith(draftTheme._id, {
      pipelineConfig: { extraction: { prompt: revisedPrompt } },
    });
    // 検証: 画面に留まり、保存できたことを表示する
    expect(
      await screen.findByText("AIパイプライン設定を保存しました。")
    ).toBeInTheDocument();
  });

  test("保存に失敗したときは、エラーを表示する", async () => {
    // 前提: テーマの更新がサーバーエラーで失敗する
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    render(<ThemePipelinePanel theme={draftTheme} />);

    const promptInput = await openExtractionStage(user);
    await user.clear(promptInput);
    await user.type(promptInput, revisedPrompt);
    await user.click(
      screen.getByRole("button", { name: "AIパイプラインを保存" })
    );

    // 検証: 失敗したことを表示し、保存できたとは表示しない
    expect(
      await screen.findByText("AIパイプライン設定の保存に失敗しました。")
    ).toBeInTheDocument();
    expect(
      screen.queryByText("AIパイプライン設定を保存しました。")
    ).not.toBeInTheDocument();
  });

  test("公開中のテーマでは、通常の編集と保存はできない", async () => {
    const user = userEvent.setup();
    render(<ThemePipelinePanel theme={activeTheme} />);

    const promptInput = await openExtractionStage(user);

    // 検証: プロンプト欄は編集できず、保存ボタンもない
    expect(promptInput).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "AIパイプラインを保存" })
    ).not.toBeInTheDocument();
  });

  test("公開中のテーマで緊急修正に成功したときは、完了したことを表示する", async () => {
    // 前提: 公開中のテーマで、抽出ステージのプロンプトの誤字を緊急修正する
    const user = userEvent.setup();
    vi.mocked(apiClient.emergencyUpdatePipelineConfig).mockResolvedValue(
      ok({
        ...activeTheme,
        pipelineConfig: { extraction: { prompt: revisedPrompt } },
      })
    );
    render(<ThemePipelinePanel theme={activeTheme} />);

    await openExtractionStage(user);
    // プロンプト欄の横の「緊急修正」（2つ目）を押す
    const [, promptEmergencyButton] = screen.getAllByRole("button", {
      name: "緊急修正",
    });
    await user.click(promptEmergencyButton);
    await user.type(
      screen.getByLabelText(/変更理由/),
      "プロンプトの誤字を修正"
    );
    await user.click(screen.getByRole("button", { name: "修正を適用" }));

    // 検証: 選んだステージと理由を送り、完了したことを表示する
    expect(apiClient.emergencyUpdatePipelineConfig).toHaveBeenCalledWith(
      activeTheme._id,
      expect.objectContaining({
        stageId: "extraction",
        reason: "プロンプトの誤字を修正",
      })
    );
    expect(
      await screen.findByText(
        "緊急修正が完了しました。変更はログに記録されました。"
      )
    ).toBeInTheDocument();
  });

  test("既定値の読み込みに失敗したときは、エラーを表示する", async () => {
    // 前提: 既定値の取得がサーバーエラーで失敗する
    vi.mocked(apiClient.getPipelineDefaults).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );

    render(<ThemePipelinePanel theme={draftTheme} />);

    expect(
      await screen.findByText(
        "パイプライン設定の読み込みに失敗しました。ページを再読み込みしてください。"
      )
    ).toBeInTheDocument();
  });
});
