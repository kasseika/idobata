/**
 * ThemeDocumentsPanel コンポーネントのユニットテスト（issue #200）
 *
 * 目的: テーマ編集画面の「参考資料」パネルの振る舞いを検証する。
 *       - 開いたときに資料の一覧（ファイル名・文字数）と、合計文字数・上限を表示すること
 *       - 下書きのテーマでは、理由なしで資料の添付・テキストの編集・削除ができること
 *       - 意見募集中のテーマでは、変更理由を入力するまで変更できず、入力した理由を送ること
 *       - 意見募集を終えたテーマでは、資料を閲覧できるが変更できないこと
 *       - 操作に失敗したときは、バックエンドが返した理由を表示すること
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type {
  ThemeDocument,
  ThemeDocumentList,
} from "../../services/api/types";
import ThemeDocumentsPanel from "./ThemeDocumentsPanel";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getThemeDocuments: vi.fn(),
    uploadThemeDocument: vi.fn(),
    updateThemeDocument: vi.fn(),
    deleteThemeDocument: vi.fn(),
  },
}));

const THEME_ID = "650000000000000000000001";

/** 登録済みの参考資料（就業規則） */
const workRulesDocument: ThemeDocument = {
  _id: "650000000000000000000101",
  fileName: "就業規則.md",
  fileType: "md",
  text: "担当者: 山田太郎\n在宅勤務は週2日まで認められています。",
  charCount: 28,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
};

/** 資料の一覧の応答を作る */
const listOf = (documents: ThemeDocument[]): ThemeDocumentList => ({
  documents,
  totalChars: documents.reduce((total, doc) => total + doc.charCount, 0),
  maxTotalChars: 100000,
});

/** 添付する Markdown ファイル（昨年度の経緯） */
const historyFile = new File(
  ["# 経緯\n在宅勤務手当は予算の都合で見送られました。"],
  "昨年度の経緯.md",
  { type: "text/markdown" }
);

const validationError = (message: string, status: number) =>
  new ApiError(ApiErrorType.VALIDATION_ERROR, message, status);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
    ok(listOf([workRulesDocument]))
  );
});

describe("一覧の表示", () => {
  test("資料のファイル名・文字数と、合計文字数・上限を表示すること", async () => {
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="draft" />);

    expect(await screen.findByText("就業規則.md")).toBeInTheDocument();
    expect(screen.getByText("28字")).toBeInTheDocument();
    expect(screen.getByText("合計 28 / 100,000 字")).toBeInTheDocument();
    expect(apiClient.getThemeDocuments).toHaveBeenCalledWith(THEME_ID);
  });

  test("資料が無いときは、その旨を表示すること", async () => {
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(ok(listOf([])));

    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="draft" />);

    expect(
      await screen.findByText("参考資料はまだ登録されていません。")
    ).toBeInTheDocument();
  });

  test("読み込みに失敗したときは、エラーを表示すること", async () => {
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "Internal Server Error"))
    );

    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="draft" />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "参考資料の読み込みに失敗しました。"
    );
  });
});

describe("下書きのテーマ", () => {
  test("ファイルを選んで追加すると、理由なしで添付し、一覧を読み直すこと", async () => {
    const user = userEvent.setup();
    const addedDocument: ThemeDocument = {
      ...workRulesDocument,
      _id: "650000000000000000000102",
      fileName: "昨年度の経緯.md",
      charCount: 26,
    };
    vi.mocked(apiClient.uploadThemeDocument).mockResolvedValue(
      ok(addedDocument)
    );
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="draft" />);
    await screen.findByText("就業規則.md");
    // 準備: 添付後の一覧には、追加した資料が含まれる
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(
      ok(listOf([workRulesDocument, addedDocument]))
    );

    await user.upload(screen.getByLabelText("追加する資料"), historyFile);
    await user.click(screen.getByRole("button", { name: "資料を追加" }));

    expect(apiClient.uploadThemeDocument).toHaveBeenCalledWith(
      THEME_ID,
      historyFile,
      undefined
    );
    expect(await screen.findByText("昨年度の経緯.md")).toBeInTheDocument();
  });

  test("ファイルを選ぶまで「資料を追加」は押せないこと", async () => {
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="draft" />);
    await screen.findByText("就業規則.md");

    expect(screen.getByRole("button", { name: "資料を追加" })).toBeDisabled();
  });

  test("添付に失敗したときは、バックエンドが返した理由を表示すること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.uploadThemeDocument).mockResolvedValue(
      err(
        validationError(
          "資料から文字を取り出せませんでした。画像だけの PDF（スキャンした資料など）には対応していません。",
          400
        )
      )
    );
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="draft" />);
    await screen.findByText("就業規則.md");

    await user.upload(screen.getByLabelText("追加する資料"), historyFile);
    await user.click(screen.getByRole("button", { name: "資料を追加" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "資料から文字を取り出せませんでした。"
    );
  });

  test("テキストを編集して保存すると、理由なしで保存し、一覧を読み直すこと", async () => {
    const user = userEvent.setup();
    const editedText =
      "担当者: （削除）\n在宅勤務は週2日まで認められています。";
    vi.mocked(apiClient.updateThemeDocument).mockResolvedValue(
      ok({ ...workRulesDocument, text: editedText })
    );
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="draft" />);
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のテキストを編集" })
    );
    const dialog = await screen.findByRole("dialog");
    const textArea = within(dialog).getByLabelText("資料のテキスト");
    expect(textArea).toHaveValue(workRulesDocument.text);
    await user.clear(textArea);
    await user.type(textArea, editedText);
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(apiClient.updateThemeDocument).toHaveBeenCalledWith(
      THEME_ID,
      workRulesDocument._id,
      { text: editedText }
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
    expect(apiClient.getThemeDocuments).toHaveBeenCalledTimes(2);
  });

  test("編集の保存が他の操作と競合したときは、ダイアログに理由を表示し、閉じないこと", async () => {
    const user = userEvent.setup();
    const conflictMessage =
      "参考資料が他の操作で変更または削除されました。読み込み直してから編集してください。";
    vi.mocked(apiClient.updateThemeDocument).mockResolvedValue(
      err(new ApiError(ApiErrorType.UNKNOWN_ERROR, conflictMessage, 409))
    );
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="draft" />);
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のテキストを編集" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("資料のテキスト"), "追記");
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      conflictMessage
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  test("削除を確認すると、理由なしで削除し、一覧を読み直すこと", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.deleteThemeDocument).mockResolvedValue(ok(undefined));
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="draft" />);
    await screen.findByText("就業規則.md");
    // 準備: 削除後の一覧は空になる
    vi.mocked(apiClient.getThemeDocuments).mockResolvedValue(ok(listOf([])));

    await user.click(
      screen.getByRole("button", { name: "就業規則.md を削除" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "削除する" }));

    expect(apiClient.deleteThemeDocument).toHaveBeenCalledWith(
      THEME_ID,
      workRulesDocument._id,
      undefined
    );
    expect(
      await screen.findByText("参考資料はまだ登録されていません。")
    ).toBeInTheDocument();
  });
});

describe("意見募集中のテーマ", () => {
  test("変更理由を入力するまで「資料を追加」は押せず、入力した理由を送ること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.uploadThemeDocument).mockResolvedValue(
      ok(workRulesDocument)
    );
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="active" />);
    await screen.findByText("就業規則.md");

    await user.upload(screen.getByLabelText("追加する資料"), historyFile);
    expect(screen.getByRole("button", { name: "資料を追加" })).toBeDisabled();

    await user.type(
      screen.getByLabelText(/^追加の理由/),
      "手当の経緯を前提として共有するため"
    );
    await user.click(screen.getByRole("button", { name: "資料を追加" }));

    expect(apiClient.uploadThemeDocument).toHaveBeenCalledWith(
      THEME_ID,
      historyFile,
      "手当の経緯を前提として共有するため"
    );
  });

  test("テキストの編集では、変更理由を入力するまで保存できず、入力した理由を送ること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.updateThemeDocument).mockResolvedValue(
      ok(workRulesDocument)
    );
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="active" />);
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のテキストを編集" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("資料のテキスト"), "追記");
    expect(within(dialog).getByRole("button", { name: "保存" })).toBeDisabled();

    await user.type(
      within(dialog).getByLabelText(/^変更理由/),
      "担当者名を公開しないため"
    );
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(apiClient.updateThemeDocument).toHaveBeenCalledWith(
      THEME_ID,
      workRulesDocument._id,
      {
        text: `${workRulesDocument.text}追記`,
        reason: "担当者名を公開しないため",
      }
    );
  });

  test("削除では、変更理由を入力するまで削除できず、入力した理由を送ること", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.deleteThemeDocument).mockResolvedValue(ok(undefined));
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="active" />);
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md を削除" })
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("button", { name: "削除する" })
    ).toBeDisabled();

    await user.type(
      within(dialog).getByLabelText(/^変更理由/),
      "古い規程を参照させないため"
    );
    await user.click(within(dialog).getByRole("button", { name: "削除する" }));

    expect(apiClient.deleteThemeDocument).toHaveBeenCalledWith(
      THEME_ID,
      workRulesDocument._id,
      "古い規程を参照させないため"
    );
  });
});

describe.each(["closed", "archived"] as const)(
  "意見募集を終えたテーマ（%s）",
  (themeStatus) => {
    test("資料のテキストは閲覧できるが、追加・編集・削除はできないこと", async () => {
      const user = userEvent.setup();
      render(
        <ThemeDocumentsPanel themeId={THEME_ID} themeStatus={themeStatus} />
      );
      await screen.findByText("就業規則.md");

      expect(
        screen.getByText("意見募集を終えたテーマの参考資料は変更できません。")
      ).toBeInTheDocument();
      expect(screen.queryByLabelText("追加する資料")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "就業規則.md を削除" })
      ).not.toBeInTheDocument();

      await user.click(
        screen.getByRole("button", { name: "就業規則.md のテキストを表示" })
      );
      const dialog = await screen.findByRole("dialog");
      const textArea = within(dialog).getByLabelText("資料のテキスト");
      expect(textArea).toHaveValue(workRulesDocument.text);
      expect(textArea).toHaveAttribute("readonly");
      expect(
        within(dialog).queryByRole("button", { name: "保存" })
      ).not.toBeInTheDocument();
    });
  }
);

describe("処理中の操作", () => {
  /** 後から結果を返せる Promise（処理中の状態を作るため） */
  const deferred = <T,>() => {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };

  test("添付の処理中は、ファイルと理由を選び直せないこと（別のファイルを黙って捨てないため）", async () => {
    const user = userEvent.setup();
    const pendingUpload =
      deferred<Awaited<ReturnType<typeof apiClient.uploadThemeDocument>>>();
    vi.mocked(apiClient.uploadThemeDocument).mockReturnValue(
      pendingUpload.promise
    );
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="active" />);
    await screen.findByText("就業規則.md");

    await user.upload(screen.getByLabelText("追加する資料"), historyFile);
    await user.type(screen.getByLabelText(/^追加の理由/), "経緯を共有するため");
    await user.click(screen.getByRole("button", { name: "資料を追加" }));

    expect(screen.getByLabelText("追加する資料")).toBeDisabled();
    expect(screen.getByLabelText(/^追加の理由/)).toBeDisabled();
    pendingUpload.resolve(ok(workRulesDocument));
    await waitFor(() =>
      expect(screen.getByLabelText("追加する資料")).toBeEnabled()
    );
  });

  test("先に始めた一覧の読み込みが後から返っても、新しい一覧を古い一覧で上書きしないこと", async () => {
    const user = userEvent.setup();
    const addedDocument: ThemeDocument = {
      ...workRulesDocument,
      _id: "650000000000000000000102",
      fileName: "昨年度の経緯.md",
    };
    // 準備: 画面を開いたときの読み込み（添付前の一覧）は、添付の後まで返らない
    const initialLoad =
      deferred<Awaited<ReturnType<typeof apiClient.getThemeDocuments>>>();
    vi.mocked(apiClient.getThemeDocuments)
      .mockReturnValueOnce(initialLoad.promise)
      .mockResolvedValue(ok(listOf([workRulesDocument, addedDocument])));
    vi.mocked(apiClient.uploadThemeDocument).mockResolvedValue(
      ok(addedDocument)
    );
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="draft" />);

    await user.upload(screen.getByLabelText("追加する資料"), historyFile);
    await user.click(screen.getByRole("button", { name: "資料を追加" }));
    expect(await screen.findByText("昨年度の経緯.md")).toBeInTheDocument();

    initialLoad.resolve(ok(listOf([workRulesDocument])));
    // 古い一覧の応答を処理し終えるまで待ってから、表示を確かめる
    await waitFor(() =>
      expect(screen.getByText("就業規則.md")).toBeInTheDocument()
    );
    expect(screen.getByText("昨年度の経緯.md")).toBeInTheDocument();
  });

  test("保存の処理中は、テキストと理由を書き換えられず、ダイアログを閉じられないこと", async () => {
    const user = userEvent.setup();
    const pendingSave =
      deferred<Awaited<ReturnType<typeof apiClient.updateThemeDocument>>>();
    vi.mocked(apiClient.updateThemeDocument).mockReturnValue(
      pendingSave.promise
    );
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="active" />);
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md のテキストを編集" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("資料のテキスト"), "追記");
    await user.type(
      within(dialog).getByLabelText(/^変更理由/),
      "担当者名を公開しないため"
    );
    await user.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(within(dialog).getByLabelText("資料のテキスト")).toHaveAttribute(
      "readonly"
    );
    expect(within(dialog).getByLabelText(/^変更理由/)).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "キャンセル" })
    ).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    pendingSave.resolve(ok(workRulesDocument));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
  });

  test("削除の処理中は、理由を書き換えられず、ダイアログを閉じられないこと", async () => {
    const user = userEvent.setup();
    const pendingDelete =
      deferred<Awaited<ReturnType<typeof apiClient.deleteThemeDocument>>>();
    vi.mocked(apiClient.deleteThemeDocument).mockReturnValue(
      pendingDelete.promise
    );
    render(<ThemeDocumentsPanel themeId={THEME_ID} themeStatus="active" />);
    await screen.findByText("就業規則.md");

    await user.click(
      screen.getByRole("button", { name: "就業規則.md を削除" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText(/^変更理由/),
      "古い規程を参照させないため"
    );
    await user.click(within(dialog).getByRole("button", { name: "削除する" }));

    expect(within(dialog).getByLabelText(/^変更理由/)).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "キャンセル" })
    ).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    pendingDelete.resolve(ok(undefined));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
  });
});
