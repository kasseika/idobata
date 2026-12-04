/**
 * テーマの新規作成ページ（ThemeCreate）のテスト（issue #201）
 *
 * 目的: 新規作成の入口を「空から作る」と「資料から作る」に分けたときの振る舞いを検証する。
 *       - 最初は「空から作る」を選んだ状態で、今までの作成フォームを表示する
 *       - 「資料から作る」では資料を選ぶだけで、タイトルなどは入力しない
 *       - 資料を選んで作成すると、仮のタイトルのテーマを作り、その編集画面の設定タブへ資料を引き渡す
 *         （添付は設定タブの参考資料パネルが行う。issue #236 と同じ仕組み）
 *       - 資料を選んでいない・添付できない資料があるときは、テーマを作らずに理由を表示する
 *       - テーマを作れなかったときは、理由を表示して画面に留まる
 *       - 作り方を切り替えて戻っても、入力した内容と選んだ資料は残る
 *       - 作成中は、作り方の切り替えと資料の変更をできなくする（表示と違う資料を引き渡したり、
 *         作成の完了で切り替え後の画面から勝手に移ったりしないため）
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../services/api/apiClient";
import { ApiError, ApiErrorType } from "../services/api/apiError";
import type { Theme } from "../services/api/types";
import ThemeCreate from "./ThemeCreate";

vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    getPipelineDefaults: vi.fn(),
    createTheme: vi.fn(),
    createUntitledTheme: vi.fn(),
  },
}));

/** 仮のタイトルで作られたテーマ */
const untitledTheme: Theme = {
  _id: "650000000000000000000007",
  title: "無題のテーマ",
  status: "draft",
};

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

/** 「資料から作る」のフォームの区分（選ばれていないときは隠れていて見つからない） */
const documentsForm = () =>
  screen.getByRole("region", { name: "資料から作る" });

/** 「空から作る」のフォームの区分 */
const blankForm = () => screen.getByRole("region", { name: "空から作る" });

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/themes/new"]}>
      <ThemeCreate />
      <CurrentLocation />
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.getPipelineDefaults).mockResolvedValue(
    ok({ stages: [] })
  );
});

describe("ThemeCreate の作り方の選択", () => {
  test("最初は「空から作る」を選んだ状態で、タイトルを入力する今までのフォームを表示する", () => {
    renderPage();

    expect(screen.getByRole("radio", { name: /空から作る/ })).toBeChecked();
    expect(
      within(blankForm()).getByRole("textbox", { name: /タイトル/ })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "資料から作る" })
    ).not.toBeInTheDocument();
  });

  test("「資料から作る」を選ぶと、タイトルの入力欄はなく、資料を選ぶ欄を表示する", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("radio", { name: /資料から作る/ }));

    expect(
      screen.queryByRole("textbox", { name: /タイトル/ })
    ).not.toBeInTheDocument();
    expect(
      within(documentsForm()).getByLabelText("添付する資料")
    ).toBeInTheDocument();
  });
});

describe("ThemeCreate の「資料から作る」", () => {
  test("資料を選んで作成すると、仮のタイトルのテーマを作り、設定タブへ選んだ資料を引き渡す", async () => {
    // 前提: 資料を2つ選んで作成し、仮のタイトルのテーマが返る
    const user = userEvent.setup();
    vi.mocked(apiClient.createUntitledTheme).mockResolvedValue(
      ok(untitledTheme)
    );
    renderPage();

    await user.click(screen.getByRole("radio", { name: /資料から作る/ }));
    await user.upload(within(documentsForm()).getByLabelText("添付する資料"), [
      workRulesFile,
      historyFile,
    ]);
    await user.click(
      within(documentsForm()).getByRole("button", { name: "作成" })
    );

    // 検証: 仮のタイトルのテーマを1つ作り、そのテーマの設定タブへ資料を2つとも引き渡す
    expect(apiClient.createUntitledTheme).toHaveBeenCalledTimes(1);
    expect(apiClient.createTheme).not.toHaveBeenCalled();
    expect(await screen.findByTestId("current-location")).toHaveTextContent(
      "/themes/650000000000000000000007?tab=settings"
    );
    const handedOver = screen.getByRole("list", {
      name: "引き渡された参考資料",
    });
    expect(handedOver).toHaveTextContent("就業規則.md");
    expect(handedOver).toHaveTextContent("昨年度の経緯.txt");
  });

  test("資料を選ばずに作成しようとすると、テーマを作らずに理由を表示する", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("radio", { name: /資料から作る/ }));
    await user.click(
      within(documentsForm()).getByRole("button", { name: "作成" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "参考資料を1つ以上選んでください。"
    );
    expect(apiClient.createUntitledTheme).not.toHaveBeenCalled();
  });

  test("対応していない形式の資料を選んで作成しようとすると、テーマを作らずにファイル名と理由を表示する", async () => {
    // 前提: ファイル選択の絞り込み（accept）を外して、Excel を選ぶ
    const user = userEvent.setup({ applyAccept: false });
    const spreadsheetFile = new File(["予算表"], "予算表.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    renderPage();

    await user.click(screen.getByRole("radio", { name: /資料から作る/ }));
    await user.upload(within(documentsForm()).getByLabelText("添付する資料"), [
      spreadsheetFile,
      workRulesFile,
    ]);
    await user.click(
      within(documentsForm()).getByRole("button", { name: "作成" })
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "予算表.xlsx: PDF・Word（docx）・テキスト・Markdown の資料だけを添付できます。"
    );
    expect(apiClient.createUntitledTheme).not.toHaveBeenCalled();
  });

  test("テーマを作れなかったときは、理由を表示して画面に留まる", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.createUntitledTheme).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "同じタイトルのテーマが同時に作られました。もう一度お試しください。",
          409
        )
      )
    );
    renderPage();

    await user.click(screen.getByRole("radio", { name: /資料から作る/ }));
    await user.upload(
      within(documentsForm()).getByLabelText("添付する資料"),
      workRulesFile
    );
    await user.click(
      within(documentsForm()).getByRole("button", { name: "作成" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "同じタイトルのテーマが同時に作られました。もう一度お試しください。"
    );
    expect(screen.getByTestId("current-location")).toHaveTextContent(
      "/themes/new"
    );
    // 検証: 作り直せるよう、作り方の切り替えと資料の変更はまたできるようになる
    expect(screen.getByRole("radio", { name: /空から作る/ })).toBeEnabled();
    expect(
      within(documentsForm()).getByLabelText("添付する資料")
    ).toBeEnabled();
  });

  test("作成中は、作り方の切り替えと資料の変更をできなくする", async () => {
    // 前提: テーマの作成の応答がまだ返ってこない
    const user = userEvent.setup();
    vi.mocked(apiClient.createUntitledTheme).mockReturnValue(
      new Promise(() => {})
    );
    renderPage();

    await user.click(screen.getByRole("radio", { name: /資料から作る/ }));
    await user.upload(
      within(documentsForm()).getByLabelText("添付する資料"),
      workRulesFile
    );
    await user.click(
      within(documentsForm()).getByRole("button", { name: "作成" })
    );

    expect(screen.getByRole("radio", { name: /空から作る/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /資料から作る/ })).toBeDisabled();
    expect(
      within(documentsForm()).getByLabelText("添付する資料")
    ).toBeDisabled();
    expect(
      within(documentsForm()).getByRole("button", { name: "選んだ資料を外す" })
    ).toBeDisabled();
  });
});

describe("ThemeCreate の作り方の切り替え", () => {
  test("「空から作る」で入力した内容は、「資料から作る」に切り替えて戻っても残る", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(
      within(blankForm()).getByRole("textbox", { name: /タイトル/ }),
      "働き方の見直し"
    );
    await user.click(screen.getByRole("radio", { name: /資料から作る/ }));
    await user.click(screen.getByRole("radio", { name: /空から作る/ }));

    expect(
      within(blankForm()).getByRole("textbox", { name: /タイトル/ })
    ).toHaveValue("働き方の見直し");
  });

  test("「資料から作る」で選んだ資料は、「空から作る」に切り替えて戻っても残る", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("radio", { name: /資料から作る/ }));
    await user.upload(
      within(documentsForm()).getByLabelText("添付する資料"),
      workRulesFile
    );
    await user.click(screen.getByRole("radio", { name: /空から作る/ }));
    await user.click(screen.getByRole("radio", { name: /資料から作る/ }));

    expect(
      within(documentsForm()).getByRole("list", { name: "選んだ資料" })
    ).toHaveTextContent("就業規則.md");
  });
});
