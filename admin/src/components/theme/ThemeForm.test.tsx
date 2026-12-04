/**
 * テーマのフォーム（ThemeForm）のテスト
 *
 * 目的: 新規作成と編集で、フォームが扱う設定の範囲が違うことを検証する。
 *       - 新規作成では、AIパイプラインの設定も一緒に作成する
 *       - 新規作成に成功すると、作成したテーマの編集画面の設定タブを開く（続けて参考資料を追加できるようにするため）
 *       - 新規作成で選んだ参考資料は送らずに、設定タブへ引き渡す（添付は設定タブの参考資料パネルが行う。issue #236）
 *       - 参考資料を選んだまま下書き以外で作成しようとすると、作成せずに理由を表示する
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

/**
 * 画面の遷移先を検証するため、現在の URL（パスとクエリ）と、
 * 遷移で引き渡された参考資料のファイル名を表示する
 */
const CurrentLocation = () => {
  const location = useLocation();
  // テストの中だけで読むため、遷移の state の形をここで決め打ちする
  const state = location.state as { pendingDocumentFiles?: File[] } | null;
  return (
    <>
      <div data-testid="current-location">
        {location.pathname}
        {location.search}
      </div>
      <ul aria-label="引き渡された参考資料">
        {state?.pendingDocumentFiles?.map((file) => (
          <li key={file.name}>{file.name}</li>
        ))}
      </ul>
    </>
  );
};

/** 新規作成画面を、遷移先を確かめられる形で表示する */
const renderCreateForm = () =>
  render(
    <MemoryRouter initialEntries={["/themes/new"]}>
      <ThemeForm />
      <CurrentLocation />
    </MemoryRouter>
  );

/** 作成時に添付する参考資料（就業規則と昨年度の経緯） */
const workRulesFile = new File(
  ["在宅勤務は週2日まで認められています。"],
  "就業規則.md",
  { type: "text/markdown" }
);
const historyFile = new File(
  ["在宅勤務手当は予算の都合で見送られました。"],
  "昨年度の経緯.txt",
  { type: "text/plain" }
);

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
    renderCreateForm();

    await user.type(screen.getByLabelText(/タイトル/), "働き方の見直し");
    await user.click(screen.getByRole("button", { name: "作成" }));

    // 検証: 参考資料をすぐ追加できるよう、一覧ではなく作成したテーマの設定タブへ移る
    expect(await screen.findByTestId("current-location")).toHaveTextContent(
      "/themes/650000000000000000000001?tab=settings"
    );
  });

  test("参考資料を選んで下書きで作成すると、テーマだけを作成し、選んだ資料を設定タブへ引き渡す", async () => {
    // 前提: 下書きのまま、参考資料を2つ選んで作成する
    const user = userEvent.setup();
    vi.mocked(apiClient.createTheme).mockResolvedValue(ok(draftTheme));
    renderCreateForm();

    await user.type(screen.getByLabelText(/タイトル/), "働き方の見直し");
    await user.upload(screen.getByLabelText("添付する資料"), [
      workRulesFile,
      historyFile,
    ]);
    await user.click(screen.getByRole("button", { name: "作成" }));

    // 検証: 作成したテーマの設定タブへ移り、選んだ資料を2つとも引き渡す
    expect(await screen.findByTestId("current-location")).toHaveTextContent(
      "/themes/650000000000000000000001?tab=settings"
    );
    const handedOver = screen.getByRole("list", {
      name: "引き渡された参考資料",
    });
    expect(handedOver).toHaveTextContent("就業規則.md");
    expect(handedOver).toHaveTextContent("昨年度の経緯.txt");
  });

  test("参考資料を選んだまま意見募集中で作成しようとすると、作成せずに理由を表示する", async () => {
    // 前提: 参考資料を選び、ステータスを意見募集中に変える
    const user = userEvent.setup();
    vi.mocked(apiClient.createTheme).mockResolvedValue(ok(draftTheme));
    renderCreateForm();

    await user.type(screen.getByLabelText(/タイトル/), "働き方の見直し");
    await user.upload(screen.getByLabelText("添付する資料"), workRulesFile);
    await user.selectOptions(screen.getByLabelText("ステータス"), "active");
    await user.click(screen.getByRole("button", { name: "作成" }));

    // 検証: 意見募集中のテーマへの添付には変更理由が要るため、作成せずに止める
    expect(
      await screen.findByText(
        "参考資料を一緒に添付できるのは、下書きで作成するときだけです。資料を外すか、ステータスを下書きにしてください。"
      )
    ).toBeInTheDocument();
    expect(apiClient.createTheme).not.toHaveBeenCalled();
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
