/**
 * テーマのフォーム（ThemeForm）のテスト
 *
 * 目的: 新規作成と編集で、フォームが扱う設定の範囲が違うことを検証する。
 *       - 新規作成では、AIパイプラインの設定も一緒に作成する
 *       - 新規作成に成功すると、作成したテーマの編集画面の設定タブを開く（続けて参考資料を追加できるようにするため）
 *       - 新規作成で選んだ参考資料は送らずに、設定タブへ引き渡す（添付は設定タブの参考資料パネルが行う。issue #236）
 *       - 参考資料を選んだまま下書き以外で作成しようとすると、作成せずに理由を表示する
 *       - 資料は続けて選ぶと加わり、選択を取り消しても消えない
 *       - 対応していない形式や大きすぎる資料は、作成前に止める（テーマだけ作られて資料が失敗するのを防ぐ）
 *       - 新規作成で既定値の読み込みに失敗したときは、エラーを表示する
 *       - 編集では、AIパイプラインを扱わない（編集ページの「AIパイプライン」タブで別に保存するため）。
 *         更新のときにパイプライン設定を送ると、タブで保存した新しい設定を古い値で上書きしてしまう
 *       - 下書きのテーマの編集では、参考資料からタイトル・説明・タグの下書きを AI に作らせられる（issue #201）。
 *         今の内容と並べて確認してから反映し、反映してもテーマは保存しない
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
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
    generateThemeDraft: vi.fn(),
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
  vi.clearAllMocks();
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

  test("資料を続けて選ぶと前の資料に加え、何も選ばずにダイアログを閉じても、選んだ資料は残す", async () => {
    // 前提: 資料を1つずつ2回に分けて選び、その後ファイル選択を取り消す
    const user = userEvent.setup();
    renderCreateForm();

    // 選ぶたびに入力欄が作り直されるため、毎回取り直す
    await user.upload(screen.getByLabelText("添付する資料"), workRulesFile);
    await user.upload(screen.getByLabelText("添付する資料"), historyFile);
    // ブラウザによっては、ダイアログを取り消すと空の選択で change が起きる
    fireEvent.change(screen.getByLabelText("添付する資料"), {
      target: { files: [] },
    });

    // 検証: 2つとも選んだ資料として残っている
    const selected = await screen.findByRole("list", { name: "選んだ資料" });
    expect(selected).toHaveTextContent("就業規則.md");
    expect(selected).toHaveTextContent("昨年度の経緯.txt");
  });

  test("対応していない形式や5MBを超える資料を選んで作成しようとすると、作成せずにファイル名と理由を表示する", async () => {
    // 前提: ファイル選択の絞り込み（accept）を外して、Excel と大きな PDF を選ぶ
    const user = userEvent.setup({ applyAccept: false });
    vi.mocked(apiClient.createTheme).mockResolvedValue(ok(draftTheme));
    const spreadsheetFile = new File(["予算表"], "予算表.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const largePdfFile = new File(
      [new Uint8Array(5 * 1024 * 1024 + 1)],
      "議事録の全文.pdf",
      { type: "application/pdf" }
    );
    renderCreateForm();

    await user.type(screen.getByLabelText(/タイトル/), "働き方の見直し");
    await user.upload(screen.getByLabelText("添付する資料"), [
      spreadsheetFile,
      largePdfFile,
      workRulesFile,
    ]);
    await user.click(screen.getByRole("button", { name: "作成" }));

    // 検証: 添付できない資料ごとに理由を示し、作成しない
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "予算表.xlsx: PDF・Word（docx）・テキスト・Markdown の資料だけを添付できます。"
    );
    expect(alert).toHaveTextContent("議事録の全文.pdf: 1ファイル5MBまでです。");
    expect(alert).not.toHaveTextContent("就業規則.md");
    expect(apiClient.createTheme).not.toHaveBeenCalled();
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

describe("ThemeForm の編集での「AIで下書きを作る」（issue #201）", () => {
  /** 参考資料から AI が作った下書き */
  const aiDraft = {
    title: "在宅勤務の制度の見直し",
    description:
      "在宅勤務の日数や申請の方法について、働き方の実情に合っているかを話し合います。",
    tags: ["働き方", "在宅勤務"],
  };

  /** 下書きのテーマ（タグ「人事」つき）の編集フォームを開き、ダイアログで下書きを作る */
  const openDialogAndGenerate = async (purpose?: string) => {
    const user = userEvent.setup();
    renderForm({ theme: { ...draftTheme, tags: ["人事"] }, isEdit: true });
    await user.click(
      await screen.findByRole("button", { name: "AIで下書きを作る" })
    );
    const dialog = await screen.findByRole("dialog");
    if (purpose !== undefined) {
      await user.type(
        within(dialog).getByLabelText(/参加者に聞きたいこと/),
        purpose
      );
    }
    await user.click(
      within(dialog).getByRole("button", { name: "下書きを作る" })
    );
    return { user, dialog };
  };

  test("書いた「参加者に聞きたいこと」を添えて、このテーマの下書きを頼む", async () => {
    vi.mocked(apiClient.generateThemeDraft).mockResolvedValue(ok(aiDraft));

    await openDialogAndGenerate("在宅勤務の日数の上限を変えるべきか聞きたい");

    expect(apiClient.generateThemeDraft).toHaveBeenCalledWith(
      draftTheme._id,
      "在宅勤務の日数の上限を変えるべきか聞きたい"
    );
  });

  test("項目ごとに今の内容と AI の下書きを並べて表示し、反映するまでフォームは変えない", async () => {
    vi.mocked(apiClient.generateThemeDraft).mockResolvedValue(ok(aiDraft));

    const { dialog } = await openDialogAndGenerate();

    // 検証: タイトル・説明・タグのそれぞれで、今の内容と下書きを並べる
    const titleRow = await within(dialog).findByRole("group", {
      name: "タイトル",
    });
    expect(titleRow).toHaveTextContent("働き方の見直し");
    expect(titleRow).toHaveTextContent("在宅勤務の制度の見直し");
    expect(
      within(dialog).getByRole("group", { name: "説明" })
    ).toHaveTextContent("在宅勤務の日数や申請の方法について");
    const tagsRow = within(dialog).getByRole("group", { name: "タグ" });
    expect(tagsRow).toHaveTextContent("人事");
    expect(tagsRow).toHaveTextContent("働き方、在宅勤務");
    // 検証: まだフォームは変わっていない
    expect(
      screen.getByLabelText(/^タイトル/, { selector: "input" })
    ).toHaveValue("働き方の見直し");
  });

  test("反映すると、フォームのタイトル・説明・タグを下書きで更新し、保存はしない。更新を押すと下書きの内容を保存する", async () => {
    vi.mocked(apiClient.generateThemeDraft).mockResolvedValue(ok(aiDraft));
    vi.mocked(apiClient.updateTheme).mockResolvedValue(ok(draftTheme));

    const { user, dialog } = await openDialogAndGenerate();
    await user.click(
      await within(dialog).findByRole("button", { name: "反映する" })
    );

    // 検証: ダイアログを閉じ、フォームの内容を下書きで置き換える。テーマはまだ保存しない
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByLabelText(/^タイトル/, { selector: "input" })
    ).toHaveValue("在宅勤務の制度の見直し");
    expect(screen.getByLabelText("説明")).toHaveValue(aiDraft.description);
    expect(
      screen.getByRole("button", { name: "タグ「働き方」を削除" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "タグ「人事」を削除" })
    ).not.toBeInTheDocument();
    expect(apiClient.updateTheme).not.toHaveBeenCalled();

    // 検証: 「更新」を押すと、下書きの内容を保存する
    await user.click(screen.getByRole("button", { name: "更新" }));
    expect(apiClient.updateTheme).toHaveBeenCalledWith(
      draftTheme._id,
      expect.objectContaining({
        title: aiDraft.title,
        description: aiDraft.description,
        tags: aiDraft.tags,
      })
    );
  });

  test("反映せずに閉じると、フォームの内容は変わらない", async () => {
    vi.mocked(apiClient.generateThemeDraft).mockResolvedValue(ok(aiDraft));

    const { user, dialog } = await openDialogAndGenerate();
    await within(dialog).findByRole("group", { name: "タイトル" });
    await user.click(
      within(dialog).getByRole("button", { name: "反映しない" })
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByLabelText(/^タイトル/, { selector: "input" })
    ).toHaveValue("働き方の見直し");
  });

  test("下書きを作れなかったときは、理由をダイアログに表示し、反映できない", async () => {
    vi.mocked(apiClient.generateThemeDraft).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "参考資料を添付してから、下書きを作ってください。",
          409
        )
      )
    );

    const { dialog } = await openDialogAndGenerate();

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "参考資料を添付してから、下書きを作ってください。"
    );
    expect(
      within(dialog).queryByRole("button", { name: "反映する" })
    ).not.toBeInTheDocument();
  });

  test("意見募集中のテーマの編集では「AIで下書きを作る」を表示しない", async () => {
    renderForm({ theme: { ...draftTheme, status: "active" }, isEdit: true });

    await screen.findByLabelText(/^タイトル/, { selector: "input" });
    expect(
      screen.queryByRole("button", { name: "AIで下書きを作る" })
    ).not.toBeInTheDocument();
  });

  test("新規作成では「AIで下書きを作る」を表示しない", async () => {
    renderForm();

    await screen.findByLabelText(/^タイトル/, { selector: "input" });
    expect(
      screen.queryByRole("button", { name: "AIで下書きを作る" })
    ).not.toBeInTheDocument();
  });
});
