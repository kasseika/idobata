/**
 * テーマのフォーム（ThemeForm）のテスト
 *
 * 目的: 新規作成と編集で、フォームが扱う設定の範囲が違うことを検証する。
 *       - 新規作成では、AIパイプラインの設定も一緒に作成する
 *       - 新規作成に成功すると、作成したテーマの編集画面の設定タブを開く（続けて参考資料を追加できるようにするため）
 *       - 新規作成で既定値の読み込みに失敗したときは、エラーを表示する
 *       - 編集では、AIパイプラインを扱わない（編集ページの「AIパイプライン」タブで別に保存するため）。
 *         更新のときにパイプライン設定を送ると、タブで保存した新しい設定を古い値で上書きしてしまう
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type { PipelineStageDefault, Theme } from "../../services/api/types";
import ThemeForm from "./ThemeForm";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getPipelineDefaults: vi.fn(),
    createTheme: vi.fn(),
    updateTheme: vi.fn(),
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

/** 抽出ステージのプロンプトを変えてある下書きのテーマ */
const draftTheme: Theme = {
  _id: "650000000000000000000001",
  title: "働き方の見直し",
  description: "これからの働き方について意見を集めます。",
  status: "draft",
  pipelineConfig: {
    extraction: { prompt: "会話から課題だけを抜き出してください。" },
  },
};

const renderForm = (props: { theme?: Theme; isEdit?: boolean } = {}) =>
  render(
    <MemoryRouter>
      <ThemeForm {...props} />
    </MemoryRouter>
  );

/** 画面の遷移先を検証するため、現在の URL（パスとクエリ）を表示する */
const CurrentLocation = () => {
  const location = useLocation();
  return (
    <div data-testid="current-location">
      {location.pathname}
      {location.search}
    </div>
  );
};

beforeEach(() => {
  vi.mocked(apiClient.getPipelineDefaults).mockResolvedValue(
    ok({ stages: [extractionStage] })
  );
});

describe("ThemeForm の新規作成", () => {
  test("AIパイプラインのプロンプトを変えて作成すると、その設定も送る", async () => {
    // 前提: タイトルを入れ、抽出ステージのプロンプトを書き換える
    const user = userEvent.setup();
    vi.mocked(apiClient.createTheme).mockResolvedValue(ok(draftTheme));
    renderForm();

    await user.type(screen.getByLabelText(/タイトル/), "働き方の見直し");
    await user.click(await screen.findByRole("button", { name: /意見の抽出/ }));
    const promptInput = screen.getByLabelText("プロンプト");
    await user.clear(promptInput);
    await user.type(promptInput, "会話から課題を漏れなく抜き出してください。");
    await user.click(screen.getByRole("button", { name: "作成" }));

    // 検証: 既定値と違うプロンプトを、テーマと一緒に作成する
    expect(apiClient.createTheme).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "働き方の見直し",
        pipelineConfig: {
          extraction: { prompt: "会話から課題を漏れなく抜き出してください。" },
        },
      })
    );
  });

  test("作成に成功すると、作成したテーマの編集画面の設定タブを開く", async () => {
    // 前提: 新規作成画面からタイトルを入れて作成し、作成したテーマが返る
    const user = userEvent.setup();
    vi.mocked(apiClient.createTheme).mockResolvedValue(ok(draftTheme));
    render(
      <MemoryRouter initialEntries={["/themes/new"]}>
        <ThemeForm />
        <CurrentLocation />
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText(/タイトル/), "働き方の見直し");
    await user.click(screen.getByRole("button", { name: "作成" }));

    // 検証: 参考資料をすぐ追加できるよう、一覧ではなく作成したテーマの設定タブへ移る
    expect(await screen.findByTestId("current-location")).toHaveTextContent(
      "/themes/650000000000000000000001?tab=settings"
    );
  });

  test("既定値の読み込みに失敗したときは、エラーを表示する", async () => {
    // 前提: 既定値の取得がサーバーエラーで失敗する
    vi.mocked(apiClient.getPipelineDefaults).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );

    renderForm();

    // 検証: 再読み込みを促すエラーを表示する
    expect(
      await screen.findByText(
        "パイプライン設定の読み込みに失敗しました。ページを再読み込みしてください。"
      )
    ).toBeInTheDocument();
  });
});

describe("ThemeForm の編集", () => {
  test("AIパイプラインを表示せず、更新のときもパイプライン設定を送らない", async () => {
    // 前提: タイトルだけを書き換えて更新する
    const user = userEvent.setup();
    vi.mocked(apiClient.updateTheme).mockResolvedValue(ok(draftTheme));
    renderForm({ theme: draftTheme, isEdit: true });

    const titleInput = await screen.findByLabelText(/タイトル/);
    await user.clear(titleInput);
    await user.type(titleInput, "働き方と休み方の見直し");
    await user.click(screen.getByRole("button", { name: "更新" }));

    // 検証: AIパイプラインの区分はない
    expect(
      screen.queryByRole("heading", { name: "AIパイプライン" })
    ).not.toBeInTheDocument();
    // 検証: 書き換えたタイトルを送り、パイプライン設定は送らない
    expect(apiClient.updateTheme).toHaveBeenCalledTimes(1);
    const [themeId, payload] = vi.mocked(apiClient.updateTheme).mock.calls[0];
    expect(themeId).toBe(draftTheme._id);
    expect(payload.title).toBe("働き方と休み方の見直し");
    expect(payload).not.toHaveProperty("pipelineConfig");
  });
});
