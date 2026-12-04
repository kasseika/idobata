/**
 * テーマ編集ページ（ThemeEdit）のタブ表示のテスト
 *
 * 目的: テーマ編集ページが、内容を「設定」「AIパイプライン」「重要論点」「その他の意見」の
 *       タブに分けて表示することを検証する。
 *       - 最初は「設定」タブを表示し、他のタブの内容は表示しない
 *       - 参考資料はテーマの内容の一部として「設定」タブに表示する
 *       - タブを切り替えると、その内容を表示し、選んだタブを URL（?tab=）に残す
 *       - URL の ?tab= で、開いたときのタブを指定できる
 *       - タブを切り替えても、設定タブで入力中の内容は消えない
 *       - 分析ツールとチャットスレッド一覧へのリンクをヘッダーに置く
 *       - 作成画面から引き渡された参考資料を参考資料パネルに渡し、パネルが添付を始めたら遷移の state を消して資料を手放す（issue #236）
 * 前提: apiClient はモックする。AIパイプライン・重要論点・参考資料・その他の意見のパネルは、
 *       それぞれのテストで検証するため、見出しだけを描く部品に置き換える。
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ok } from "neverthrow";
import React from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../services/api/apiClient";
import type { Theme } from "../services/api/types";
import ThemeEdit from "./ThemeEdit";

vi.mock("../services/api/apiClient", () => ({
  apiClient: {
    getThemeById: vi.fn(),
    getPipelineDefaults: vi.fn(),
  },
}));
vi.mock("../components/theme/ThemePipelinePanel", () => ({
  default: () => <p>AIパイプラインパネルの内容</p>,
}));
vi.mock("../components/theme/SharpQuestionsPanel", () => ({
  default: () => <p>重要論点パネルの内容</p>,
}));
vi.mock("../components/theme/ThemeDocumentsPanel", () => ({
  // 作成画面から引き渡された資料を受け取ったかを確かめるため、ファイル名を描く。
  // 添付を始めたことを知らせる操作は、ボタンで代わりに行う
  default: ({
    pendingFiles,
    onPendingFilesTaken,
  }: {
    pendingFiles?: readonly File[];
    onPendingFilesTaken?: () => void;
  }) => (
    <div>
      <p>参考資料パネルの内容</p>
      <ul aria-label="パネルが受け取った資料">
        {pendingFiles?.map((file) => (
          <li key={file.name}>{file.name}</li>
        ))}
      </ul>
      <button type="button" onClick={onPendingFilesTaken}>
        資料の添付を始める
      </button>
    </div>
  ),
}));
vi.mock("../components/theme/OtherOpinionsPanel", () => ({
  default: () => <p>その他の意見パネルの内容</p>,
}));

const theme: Theme = {
  _id: "650000000000000000000001",
  title: "働き方の見直し",
  description: "これからの働き方について意見を集めます。",
  status: "draft",
};

/**
 * 現在の URL のクエリ文字列と、遷移の state が残っているかを表示する
 * （タブが URL に残ること、引き渡された資料が state から消えることを確かめるため）
 */
const LocationProbe = () => {
  const location = useLocation();
  return (
    <>
      <output aria-label="現在のクエリ">{location.search}</output>
      <output aria-label="遷移の state">
        {location.state === null ? "なし" : "あり"}
      </output>
    </>
  );
};

/** 指定した URL（state を含めてもよい）でテーマ編集ページを表示する */
const renderPage = (
  initialEntry:
    | string
    | {
        pathname: string;
        search: string;
        state: unknown;
      } = `/themes/${theme._id}`
) =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path="/themes/:themeId"
          element={
            <>
              <ThemeEdit />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.mocked(apiClient.getThemeById).mockResolvedValue(ok(theme));
  vi.mocked(apiClient.getPipelineDefaults).mockResolvedValue(
    ok({ stages: [] })
  );
});

describe("テーマ編集ページのタブ", () => {
  test("最初は設定タブを表示し、他のタブの内容は表示しない", async () => {
    renderPage();

    // 検証: 設定タブが選ばれ、テーマのタイトルを編集できる
    expect(
      await screen.findByRole("tab", { name: "設定", selected: true })
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/タイトル/)).toHaveValue("働き方の見直し");
    // 検証: 参考資料も設定タブで見える
    expect(screen.getByText("参考資料パネルの内容")).toBeVisible();
    // 検証: 他のタブの内容は見えない
    expect(screen.getByText("AIパイプラインパネルの内容")).not.toBeVisible();
    expect(screen.getByText("重要論点パネルの内容")).not.toBeVisible();
    expect(screen.getByText("その他の意見パネルの内容")).not.toBeVisible();
  });

  test("重要論点タブを選ぶと、その内容を表示し、URL にタブを残す", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("tab", { name: "重要論点" }));

    // 検証: 重要論点の内容が見え、設定の内容は隠れる
    expect(screen.getByText("重要論点パネルの内容")).toBeVisible();
    expect(screen.getByLabelText(/タイトル/)).not.toBeVisible();
    // 検証: 再読み込みしても同じタブを開けるよう、URL に残る
    expect(screen.getByLabelText("現在のクエリ")).toHaveTextContent(
      "?tab=questions"
    );
  });

  test("URL の ?tab=pipeline で開くと、AIパイプラインタブを表示する", async () => {
    renderPage(`/themes/${theme._id}?tab=pipeline`);

    expect(
      await screen.findByRole("tab", { name: "AIパイプライン", selected: true })
    ).toBeInTheDocument();
    expect(screen.getByText("AIパイプラインパネルの内容")).toBeVisible();
    expect(screen.getByLabelText(/タイトル/)).not.toBeVisible();
  });

  test("URL の tab が知らない値のときは、設定タブを表示する", async () => {
    renderPage(`/themes/${theme._id}?tab=unknown`);

    expect(
      await screen.findByRole("tab", { name: "設定", selected: true })
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/タイトル/)).toBeVisible();
  });

  test("タブを切り替えて戻っても、設定タブで入力中の内容は残る", async () => {
    const user = userEvent.setup();
    renderPage();

    // 前提: 保存せずにタイトルを書き換える
    const titleInput = await screen.findByLabelText(/タイトル/);
    await user.clear(titleInput);
    await user.type(titleInput, "働き方と休み方の見直し");

    await user.click(screen.getByRole("tab", { name: "その他の意見" }));
    await user.click(screen.getByRole("tab", { name: "設定" }));

    // 検証: 書き換えたタイトルが残っている
    expect(screen.getByLabelText(/タイトル/)).toHaveValue(
      "働き方と休み方の見直し"
    );
  });

  test("ヘッダーに、チャットスレッド一覧と分析ツールへのリンクを置く", async () => {
    renderPage();

    // 検証: 各リンクが、このテーマのページを指している
    expect(
      await screen.findByRole("link", { name: "チャットスレッド一覧" })
    ).toHaveAttribute("href", `/themes/${theme._id}/threads`);
    expect(screen.getByRole("link", { name: "埋め込み生成" })).toHaveAttribute(
      "href",
      `/themes/${theme._id}/embeddings`
    );
    expect(screen.getByRole("link", { name: "ベクトル検索" })).toHaveAttribute(
      "href",
      `/themes/${theme._id}/vector-search`
    );
    expect(
      screen.getByRole("link", { name: "クラスタリング" })
    ).toHaveAttribute("href", `/themes/${theme._id}/clustering`);
  });
});

describe("作成画面から引き渡された参考資料（issue #236）", () => {
  /** 作成画面で選ばれた参考資料（就業規則） */
  const workRulesFile = new File(
    ["在宅勤務は週2日まで認められています。"],
    "就業規則.md",
    { type: "text/markdown" }
  );

  test("引き渡された資料を参考資料パネルに渡し、パネルが添付を始めるまでは遷移の state を残す", async () => {
    // 前提: 作成画面から、資料を持って設定タブへ移ってきた
    renderPage({
      pathname: `/themes/${theme._id}`,
      search: "?tab=settings",
      state: { pendingDocumentFiles: [workRulesFile] },
    });

    // 検証: パネルが資料を受け取る
    expect(
      await screen.findByRole("list", { name: "パネルが受け取った資料" })
    ).toHaveTextContent("就業規則.md");
    // 検証: 添付を始める前に再読み込みしても資料を失わないよう、state は残す
    expect(screen.getByLabelText("遷移の state")).toHaveTextContent("あり");
  });

  test("パネルが添付を始めたら、二重に添付しないよう、遷移の state を消して資料を手放す", async () => {
    // 前提: 作成画面から資料を持って移ってきて、パネルが添付を始めた
    const user = userEvent.setup();
    renderPage({
      pathname: `/themes/${theme._id}`,
      search: "?tab=settings",
      state: { pendingDocumentFiles: [workRulesFile] },
    });
    await user.click(
      await screen.findByRole("button", { name: "資料の添付を始める" })
    );

    // 検証: 遷移の state は消え、選んでいたタブは URL に残る
    expect(screen.getByLabelText("遷移の state")).toHaveTextContent("なし");
    expect(screen.getByLabelText("現在のクエリ")).toHaveTextContent(
      "?tab=settings"
    );
    // 検証: パネルを作り直しても添付し直さないよう、資料はもう渡さない
    expect(
      screen.getByRole("list", { name: "パネルが受け取った資料" })
    ).toBeEmptyDOMElement();
  });

  test("遷移の state の形が想定と違うときは、エラーを記録し、資料を渡さない", async () => {
    // 前提: ファイルではない値が state に入っている
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    renderPage({
      pathname: `/themes/${theme._id}`,
      search: "?tab=settings",
      state: { pendingDocumentFiles: ["就業規則.md"] },
    });

    // 検証: パネルは資料を受け取らず、引き渡しの不具合をエラーとして記録する
    expect(
      await screen.findByRole("list", { name: "パネルが受け取った資料" })
    ).toBeEmptyDOMElement();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
