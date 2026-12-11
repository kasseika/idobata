/**
 * テーマ編集画面の重要論点パネル（SharpQuestionsPanel）のテスト
 *
 * 目的:
 *   「気になる」の数（issue #178）: 管理者が、どの重要論点に「気になる」が集まったかを把握できることを検証する。
 *       - 論点ごとに「気になる」の数を表示すること（付いていない論点は 0）
 *       - 数の読み込みに失敗したときは、0 と誤解させずにエラーを表示すること
 *   論点ごとの生成ボタン（issue #227）: 押したボタンの論点について生成することを検証する。
 *       - 「イラストまとめ」は、選択中の行に関係なく、押した行の論点について生成すること
 *       - 行の中のボタンは、キーボード（Enter）でも押せること
 *   論点の削除（issue #272）: 増えすぎた論点を、管理者が確認したうえで削除できることを検証する。
 *       - 削除の前に確認ダイアログを出し、確認したときだけ削除して一覧を読み直すこと
 *       - 意見募集中のテーマでは、参加者がその論点で会話できなくなることを確認ダイアログで警告すること
 *       - 削除に失敗したときは、ダイアログにエラーを表示すること
 *   テーマの切り替え: 前のテーマの応答や再読み込みで、新しいテーマの一覧を上書きしないことを検証する。
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type { Question, Theme, ThemeStatus } from "../../services/api/types";
import SharpQuestionsPanel from "./SharpQuestionsPanel";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getQuestionsByTheme: vi.fn(),
    getQuestionLikeCounts: vi.fn(),
    generateQuestions: vi.fn(),
    generateVisualReport: vi.fn(),
    generateDebateAnalysis: vi.fn(),
    deleteQuestion: vi.fn(),
  },
}));

const theme: Theme = {
  _id: "650000000000000000000001",
  title: "働き方の見直し",
  description: "これからの働き方について意見を集めます。",
  status: "active",
};

const workStyleQuestion: Question = {
  _id: "650000000000000000000011",
  themeId: theme._id,
  tagLine: "在宅と出社の両立",
  questionText: "在宅勤務と出社をどう両立させればよいだろうか？",
  createdAt: "2026-11-10T09:00:00.000Z",
  updatedAt: "2026-11-10T09:00:00.000Z",
};
const evaluationQuestion: Question = {
  _id: "650000000000000000000012",
  themeId: theme._id,
  tagLine: "評価への納得感",
  questionText: "評価への納得感を高めるにはどうすればよいだろうか？",
  createdAt: "2026-11-11T09:00:00.000Z",
  updatedAt: "2026-11-11T09:00:00.000Z",
};

/** パネルを表示する。テーマのステータスは、指定がなければ意見募集中（active）とする */
const renderPanel = (themeStatus: ThemeStatus = theme.status) =>
  render(
    <MemoryRouter>
      <SharpQuestionsPanel themeId={theme._id} themeStatus={themeStatus} />
    </MemoryRouter>
  );

/** 論点の見出しから、その論点の行を探す */
const findQuestionRow = async (tagLine: string) => {
  const cell = await screen.findByText(tagLine);
  const row = cell.closest("tr");
  if (!row) throw new Error(`「${tagLine}」の行が見つかりません`);
  return row;
};

beforeEach(() => {
  vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
    ok([workStyleQuestion, evaluationQuestion])
  );
});

describe("SharpQuestionsPanel の重要論点一覧の「気になる」", () => {
  test("論点ごとに「気になる」の数を表示する", async () => {
    // 前提: 在宅と出社の論点に3件、評価の論点には0件
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(
      ok({ [workStyleQuestion._id]: 3, [evaluationQuestion._id]: 0 })
    );

    renderPanel();

    // 検証: 一覧に「気になる」の列があり、各行に論点の数が出る
    expect(
      await screen.findByRole("columnheader", { name: "気になる" })
    ).toBeInTheDocument();
    const workStyleRow = await findQuestionRow("在宅と出社の両立");
    expect(await within(workStyleRow).findByText("3")).toBeInTheDocument();
    const evaluationRow = await findQuestionRow("評価への納得感");
    expect(await within(evaluationRow).findByText("0")).toBeInTheDocument();
    expect(apiClient.getQuestionLikeCounts).toHaveBeenCalledWith(theme._id);
  });

  test("前の読み込みの応答が後から届いても、新しい読み込みの数を表示し続ける", async () => {
    // 前提: 別のテーマ（福利厚生）に切り替える。前のテーマ（働き方）の数の応答は、
    //       切り替え後のテーマの応答より遅れて届く
    const benefitsTheme: Theme = {
      _id: "650000000000000000000002",
      title: "福利厚生の見直し",
      status: "active",
    };
    const lunchQuestion: Question = {
      _id: "650000000000000000000021",
      themeId: benefitsTheme._id,
      tagLine: "社員食堂",
      questionText:
        "社員食堂をもっと使いやすくするにはどうすればよいだろうか？",
      createdAt: "2026-11-12T09:00:00.000Z",
      updatedAt: "2026-11-12T09:00:00.000Z",
    };
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) =>
        ok(
          themeId === benefitsTheme._id ? [lunchQuestion] : [workStyleQuestion]
        )
    );
    let resolveStaleLikeCounts: (counts: Record<string, number>) => void =
      () => {};
    vi.mocked(apiClient.getQuestionLikeCounts).mockImplementation(
      async (themeId) => {
        if (themeId === benefitsTheme._id) {
          return ok({ [lunchQuestion._id]: 7 });
        }
        return ok(
          await new Promise<Record<string, number>>((resolve) => {
            resolveStaleLikeCounts = resolve;
          })
        );
      }
    );

    const { rerender } = renderPanel();
    await screen.findByText("在宅と出社の両立");
    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsTheme._id} themeStatus="active" />
      </MemoryRouter>
    );
    const lunchRow = await findQuestionRow("社員食堂");
    expect(await within(lunchRow).findByText("7")).toBeInTheDocument();

    // 前のテーマの応答が、ここで遅れて届く
    await act(async () => {
      resolveStaleLikeCounts({ [workStyleQuestion._id]: 3 });
    });

    // 検証: 切り替え後のテーマの数（7）が残る
    expect(within(lunchRow).getByText("7")).toBeInTheDocument();
  });

  test("数の読み込みに失敗したときは、エラーを表示する", async () => {
    // 前提: 「気になる」の数の取得がサーバーエラーで失敗する
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );

    renderPanel();

    // 検証: エラーを表示し、論点の行に 0 を出さない
    expect(
      await screen.findByText("「気になる」の数の読み込みに失敗しました。")
    ).toBeInTheDocument();
    const workStyleRow = await findQuestionRow("在宅と出社の両立");
    expect(within(workStyleRow).queryByText("0")).not.toBeInTheDocument();
  });
});

describe("SharpQuestionsPanel の論点ごとの生成ボタン", () => {
  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
    vi.mocked(apiClient.generateVisualReport).mockResolvedValue(
      ok({ message: "生成を開始しました" })
    );
    vi.mocked(apiClient.generateDebateAnalysis).mockResolvedValue(
      ok({ message: "生成を開始しました" })
    );
  });

  test("どの行も選ばずにイラストまとめを押すと、押した行の論点について生成する", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(
      await screen.findByRole("button", {
        name: "「評価への納得感」のイラストまとめを更新する",
      })
    );

    // 検証: 押した行（評価への納得感）の論点で生成を始める
    expect(apiClient.generateVisualReport).toHaveBeenCalledTimes(1);
    expect(apiClient.generateVisualReport).toHaveBeenCalledWith(
      theme._id,
      evaluationQuestion._id
    );
  });

  test("別の行を選んでいても、押した行の論点について生成する", async () => {
    // 前提: 先に「在宅と出社の両立」の行を選んでおく
    const user = userEvent.setup();
    renderPanel();
    await user.click(await findQuestionRow("在宅と出社の両立"));

    await user.click(
      screen.getByRole("button", {
        name: "「評価への納得感」のイラストまとめを更新する",
      })
    );

    // 検証: 選んでいた行ではなく、押した行の論点で生成を始める
    expect(apiClient.generateVisualReport).toHaveBeenCalledWith(
      theme._id,
      evaluationQuestion._id
    );
  });

  test("行の中のボタンは、キーボードの Enter でも押せる", async () => {
    const user = userEvent.setup();
    renderPanel();

    // 前提: 論点まとめのボタンにフォーカスを移す
    const debateButton = await screen.findByRole("button", {
      name: "「在宅と出社の両立」の論点まとめを更新する",
    });
    debateButton.focus();
    await user.keyboard("{Enter}");

    // 検証: ボタンの操作として、その論点の論点まとめの生成を始める
    expect(apiClient.generateDebateAnalysis).toHaveBeenCalledWith(
      theme._id,
      workStyleQuestion._id
    );
  });
});

describe("SharpQuestionsPanel のテーマの切り替え", () => {
  /** 福利厚生の見直しのテーマ（切り替え先） */
  const benefitsThemeId = "650000000000000000000002";
  const lunchQuestion: Question = {
    _id: "650000000000000000000021",
    themeId: benefitsThemeId,
    tagLine: "社員食堂",
    questionText: "社員食堂をもっと使いやすくするにはどうすればよいだろうか？",
    createdAt: "2026-11-12T09:00:00.000Z",
    updatedAt: "2026-11-12T09:00:00.000Z",
  };

  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("前のテーマの論点一覧が後から届いても、切り替え後のテーマの一覧を表示し続ける", async () => {
    // 前提: 働き方のテーマの一覧は、切り替え後のテーマの一覧より遅れて届く
    let resolveStaleQuestions: (questions: Question[]) => void = () => {};
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) => {
        if (themeId === benefitsThemeId) return ok([lunchQuestion]);
        return ok(
          await new Promise<Question[]>((resolve) => {
            resolveStaleQuestions = resolve;
          })
        );
      }
    );

    const { rerender } = renderPanel();
    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsThemeId} themeStatus="active" />
      </MemoryRouter>
    );
    expect(await screen.findByText("社員食堂")).toBeInTheDocument();

    // 前のテーマの一覧が、ここで遅れて届く
    await act(async () => {
      resolveStaleQuestions([workStyleQuestion]);
    });

    // 検証: 切り替え後のテーマの一覧が残り、前のテーマの論点は出ない
    expect(screen.getByText("社員食堂")).toBeInTheDocument();
    expect(screen.queryByText("在宅と出社の両立")).not.toBeInTheDocument();
  });

  test("論点の生成後の再読み込みは、生成したテーマを表示している間だけ行う", async () => {
    // 前提: 生成を始めると、5秒後に一覧を読み直す
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    vi.mocked(apiClient.generateQuestions).mockResolvedValue(ok(undefined));
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) =>
        ok(themeId === benefitsThemeId ? [lunchQuestion] : [workStyleQuestion])
    );
    const countWorkStyleFetches = () =>
      vi
        .mocked(apiClient.getQuestionsByTheme)
        .mock.calls.filter(([themeId]) => themeId === theme._id).length;

    // 同じテーマを表示し続けた場合は、5秒後に読み直す（再読み込みを検知できることの確認）
    const { rerender, unmount } = renderPanel();
    await screen.findByText("在宅と出社の両立");
    await user.click(screen.getByRole("button", { name: "さらに生成する" }));
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(countWorkStyleFetches()).toBe(2);

    // 生成した直後に別のテーマへ切り替えた場合は、前のテーマを読み直さない
    await user.click(screen.getByRole("button", { name: "さらに生成する" }));
    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsThemeId} themeStatus="active" />
      </MemoryRouter>
    );
    await screen.findByText("社員食堂");
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });

    // 検証: 前のテーマの読み直しは増えず、切り替え後のテーマの一覧が残る
    expect(countWorkStyleFetches()).toBe(2);
    expect(screen.getByText("社員食堂")).toBeInTheDocument();
    unmount();
  });

  test("削除の確認ダイアログを開いたまま別のテーマに切り替えると、ダイアログを閉じる", async () => {
    // 前提: 働き方のテーマで、在宅と出社の論点の削除の確認ダイアログを開く
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) =>
        ok(themeId === benefitsThemeId ? [lunchQuestion] : [workStyleQuestion])
    );
    const user = userEvent.setup();
    const { rerender } = renderPanel();
    const row = await findQuestionRow("在宅と出社の両立");
    await user.click(
      within(row).getByRole("button", {
        name: "「在宅と出社の両立」を削除する",
      })
    );
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsThemeId} themeStatus="active" />
      </MemoryRouter>
    );

    // 検証: 前のテーマの論点を、切り替え後のテーマで削除できる状態を残さない
    await screen.findByText("社員食堂");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("削除の応答が別のテーマに切り替えた後に届いても、前のテーマを読み直さない", async () => {
    // 前提: 働き方のテーマで削除を確認する。削除の応答は、別のテーマに切り替えた後に届く
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) =>
        ok(themeId === benefitsThemeId ? [lunchQuestion] : [workStyleQuestion])
    );
    let resolveDeletion: () => void = () => {};
    vi.mocked(apiClient.deleteQuestion).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDeletion = () =>
            resolve(ok({ message: "Question deleted successfully" }));
        })
    );
    const countWorkStyleFetches = () =>
      vi
        .mocked(apiClient.getQuestionsByTheme)
        .mock.calls.filter(([themeId]) => themeId === theme._id).length;
    const user = userEvent.setup();
    const { rerender } = renderPanel();
    const row = await findQuestionRow("在宅と出社の両立");
    await user.click(
      within(row).getByRole("button", {
        name: "「在宅と出社の両立」を削除する",
      })
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "削除する" }));

    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsThemeId} themeStatus="active" />
      </MemoryRouter>
    );
    await screen.findByText("社員食堂");
    await act(async () => {
      resolveDeletion();
    });

    // 検証: 前のテーマの一覧を読み直さず、切り替え後のテーマの一覧が残る
    expect(countWorkStyleFetches()).toBe(1);
    expect(screen.getByText("社員食堂")).toBeInTheDocument();
  });
});

describe("SharpQuestionsPanel の論点の削除", () => {
  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
    vi.mocked(apiClient.deleteQuestion).mockReset();
  });

  /** 論点の行の削除ボタンを押し、開いた確認ダイアログを返す */
  const openDeleteDialog = async (
    user: ReturnType<typeof userEvent.setup>,
    tagLine: string
  ) => {
    const row = await findQuestionRow(tagLine);
    await user.click(
      within(row).getByRole("button", { name: `「${tagLine}」を削除する` })
    );
    return screen.findByRole("dialog");
  };

  test("確認ダイアログで「削除する」を押すと、その論点を削除して一覧を読み直す", async () => {
    // 前提: 削除後の一覧には、評価の論点だけが残る
    vi.mocked(apiClient.deleteQuestion).mockResolvedValue(
      ok({ message: "Question deleted successfully" })
    );
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openDeleteDialog(user, "在宅と出社の両立");
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([evaluationQuestion])
    );

    // 検証: ダイアログに削除する論点の文が出る
    expect(
      within(dialog).getByText(/在宅勤務と出社をどう両立させればよいだろうか？/)
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "削除する" }));

    // 検証: 押した論点を削除し、ダイアログを閉じて、読み直した一覧から論点が消える
    expect(apiClient.deleteQuestion).toHaveBeenCalledWith(
      theme._id,
      workStyleQuestion._id
    );
    expect(await screen.findByText("評価への納得感")).toBeInTheDocument();
    expect(screen.queryByText("在宅と出社の両立")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("確認ダイアログで「キャンセル」を押すと、削除しない", async () => {
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openDeleteDialog(user, "在宅と出社の両立");

    await user.click(
      within(dialog).getByRole("button", { name: "キャンセル" })
    );

    // 検証: 削除 API を呼ばず、論点は一覧に残る
    expect(apiClient.deleteQuestion).not.toHaveBeenCalled();
    expect(screen.getByText("在宅と出社の両立")).toBeInTheDocument();
  });

  test("意見募集中のテーマでは、参加者がその論点で会話できなくなることを警告する", async () => {
    const user = userEvent.setup();
    renderPanel("active");
    const dialog = await openDeleteDialog(user, "在宅と出社の両立");

    expect(
      within(dialog).getByText(/参加者はこの論点で会話できなくなります/)
    ).toBeInTheDocument();
  });

  test("下書きのテーマでは、参加者についての警告を出さない", async () => {
    const user = userEvent.setup();
    renderPanel("draft");
    const dialog = await openDeleteDialog(user, "在宅と出社の両立");

    expect(
      within(dialog).queryByText(/参加者はこの論点で会話できなくなります/)
    ).not.toBeInTheDocument();
    // 元に戻せないことは、ステータスに関係なく伝える
    expect(within(dialog).getByText(/元に戻せません/)).toBeInTheDocument();
  });

  test("削除に失敗したときは、ダイアログにエラーを表示し、論点は一覧に残す", async () => {
    vi.mocked(apiClient.deleteQuestion).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openDeleteDialog(user, "在宅と出社の両立");

    await user.click(within(dialog).getByRole("button", { name: "削除する" }));

    expect(
      await within(dialog).findByText("重要論点の削除に失敗しました。")
    ).toBeInTheDocument();
    expect(screen.getByText("在宅と出社の両立")).toBeInTheDocument();
  });
});
