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
 *   下書きの論点の公開と削除（issue #272）: 生成した論点は下書きになり、管理者が確認して整理できることを検証する。
 *       - 論点ごとに「下書き」「公開中」を表示すること
 *       - 下書きの論点だけを、確認ダイアログを経て公開・削除できること（公開中の論点は削除できない）
 *       - 下書きの論点では、イラストまとめ・論点まとめ・市民意見レポートを生成できないこと
 *       - 公開・削除に失敗したときは、ダイアログにエラーを表示すること
 *   公開中の論点の取り下げ（issue #272）: 公開した論点は削除せず、理由を書いて取り下げられることを検証する。
 *       - 公開中の論点だけに「取り下げる」を出し、理由を書かないと取り下げられないこと
 *       - 取り下げた論点は「取り下げ済み」と、取り下げの理由・日付を表示し、生成ボタンを押せないこと
 *   重要論点の作り直し（issue #293）: 再生成で論点が積み上がらないことを検証する。
 *       - 論点が無いときは「生成する」、あるときは「作り直す」だけを出すこと
 *       - 下書きがあるときは、置き換わる下書きの数を確認ダイアログで伝えてから作り直すこと
 *       - 作り直したら一覧を読み直し、生成中（409）などで断られたらサーバーの理由を表示すること
 *       - 論点一覧を読み込めるまでは生成ボタンを押せないこと（下書きの数を確かめずに作り直さないため）
 *       - 生成中に別のテーマへ切り替えたら、切り替え後のテーマの生成ボタンを押せること
 *   公開と同時の取り下げ（issue #293）: 下書きを公開する確認ダイアログで、古い公開中の論点をまとめて取り下げられることを検証する。
 *       - 公開中の論点だけを選べ、既定では何も選ばないこと
 *       - 1件以上選んだら理由を書かないと公開できず、選んだ論点と理由を送ること
 *       - 取り下げに失敗した論点を伝えること
 *   テーマの切り替え: 前のテーマの応答や再読み込みで、新しいテーマの一覧を上書きしないことを検証する。
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { err, ok } from "neverthrow";
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type { Question, Theme } from "../../services/api/types";
import SharpQuestionsPanel from "./SharpQuestionsPanel";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getQuestionsByTheme: vi.fn(),
    getQuestionLikeCounts: vi.fn(),
    generateQuestions: vi.fn(),
    generateVisualReport: vi.fn(),
    generateDebateAnalysis: vi.fn(),
    deleteQuestion: vi.fn(),
    publishQuestion: vi.fn(),
    withdrawQuestion: vi.fn(),
  },
}));

const theme: Theme = {
  _id: "650000000000000000000001",
  title: "働き方の見直し",
  description: "これからの働き方について意見を集めます。",
  status: "active",
};

/** 生成したばかりで、まだ公開していない論点 */
const workStyleQuestion: Question = {
  _id: "650000000000000000000011",
  themeId: theme._id,
  tagLine: "在宅と出社の両立",
  questionText: "在宅勤務と出社をどう両立させればよいだろうか？",
  status: "draft",
  createdAt: "2026-11-10T09:00:00.000Z",
  updatedAt: "2026-11-10T09:00:00.000Z",
};
/** 公開中の論点 */
const evaluationQuestion: Question = {
  _id: "650000000000000000000012",
  themeId: theme._id,
  tagLine: "評価への納得感",
  questionText: "評価への納得感を高めるにはどうすればよいだろうか？",
  status: "published",
  createdAt: "2026-11-11T09:00:00.000Z",
  updatedAt: "2026-11-11T09:00:00.000Z",
};

/** パネルを表示する */
const renderPanel = () =>
  render(
    <MemoryRouter>
      <SharpQuestionsPanel themeId={theme._id} />
    </MemoryRouter>
  );

/**
 * 押せる状態になった生成ボタンを探す
 *
 * 注意: 論点一覧を読み込むまでは、生成ボタンを押せない（issue #293）
 */
const findEnabledGenerateButton = async (name: "生成する" | "作り直す") => {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
};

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
        <SharpQuestionsPanel themeId={benefitsTheme._id} />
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
      name: "「評価への納得感」の論点まとめを更新する",
    });
    debateButton.focus();
    await user.keyboard("{Enter}");

    // 検証: ボタンの操作として、その論点の論点まとめの生成を始める
    expect(apiClient.generateDebateAnalysis).toHaveBeenCalledWith(
      theme._id,
      evaluationQuestion._id
    );
  });

  test("下書きの論点では、イラストまとめ・論点まとめ・市民意見レポートを生成できない", async () => {
    renderPanel();
    const row = await findQuestionRow("在宅と出社の両立");

    // 検証: 下書きの論点の生成ボタンはすべて押せない（公開してから生成する）
    for (const name of ["イラストまとめ", "論点まとめ", "市民意見レポート"]) {
      expect(
        within(row).getByRole("button", {
          name: `「在宅と出社の両立」の${name}を更新する`,
        })
      ).toBeDisabled();
    }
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
        <SharpQuestionsPanel themeId={benefitsThemeId} />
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

  test("作り直しの応答が別のテーマに切り替えた後に届いたら、前のテーマを読み直さない", async () => {
    // 前提: 働き方のテーマには公開中の論点だけがあり（確認ダイアログを出さずに作り直す）、
    //       作り直しの応答は、別のテーマに切り替えた後に届く
    let resolveGeneration: () => void = () => {};
    vi.mocked(apiClient.generateQuestions).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveGeneration = () =>
            resolve(
              ok({
                message: "作り直しました",
                savedCount: 1,
                replacedDraftCount: 0,
              })
            );
        })
    );
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) =>
        ok(themeId === benefitsThemeId ? [lunchQuestion] : [evaluationQuestion])
    );
    const countWorkStyleFetches = () =>
      vi
        .mocked(apiClient.getQuestionsByTheme)
        .mock.calls.filter(([themeId]) => themeId === theme._id).length;
    const user = userEvent.setup();

    const { rerender } = renderPanel();
    await user.click(await findEnabledGenerateButton("作り直す"));
    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsThemeId} />
      </MemoryRouter>
    );
    await screen.findByText("社員食堂");
    await act(async () => {
      resolveGeneration();
    });

    // 検証: 前のテーマの読み直しは増えず（最初の1回だけ）、切り替え後のテーマの一覧と画面が残る
    expect(countWorkStyleFetches()).toBe(1);
    expect(screen.getByText("社員食堂")).toBeInTheDocument();
    expect(screen.queryByText(/作り直しました/)).not.toBeInTheDocument();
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
        <SharpQuestionsPanel themeId={benefitsThemeId} />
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
        <SharpQuestionsPanel themeId={benefitsThemeId} />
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

  test("確認ダイアログで、元に戻せないことを伝える", async () => {
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openDeleteDialog(user, "在宅と出社の両立");

    expect(within(dialog).getByText(/元に戻せません/)).toBeInTheDocument();
  });

  test("公開中の論点には、削除ボタンを出さない", async () => {
    renderPanel();
    const row = await findQuestionRow("評価への納得感");

    // 検証: 公開した論点は参加者が見ているため削除できない（下書きの論点には削除ボタンがある）
    expect(
      within(row).queryByRole("button", {
        name: "「評価への納得感」を削除する",
      })
    ).not.toBeInTheDocument();
    expect(
      within(await findQuestionRow("在宅と出社の両立")).getByRole("button", {
        name: "「在宅と出社の両立」を削除する",
      })
    ).toBeInTheDocument();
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

describe("SharpQuestionsPanel の論点の状態と公開（issue #272）", () => {
  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
    vi.mocked(apiClient.publishQuestion).mockReset();
  });

  /** 論点の行の公開ボタンを押し、開いた確認ダイアログを返す */
  const openPublishDialog = async (
    user: ReturnType<typeof userEvent.setup>,
    tagLine: string
  ) => {
    const row = await findQuestionRow(tagLine);
    await user.click(
      within(row).getByRole("button", { name: `「${tagLine}」を公開する` })
    );
    return screen.findByRole("dialog");
  };

  test("論点ごとに、下書きか公開中かを表示する", async () => {
    renderPanel();

    expect(
      within(await findQuestionRow("在宅と出社の両立")).getByText("下書き")
    ).toBeInTheDocument();
    expect(
      within(await findQuestionRow("評価への納得感")).getByText("公開中")
    ).toBeInTheDocument();
  });

  test("状態を持たない以前の論点は、公開中として表示し、公開ボタンも削除ボタンも出さない", async () => {
    // 前提: 下書きの仕組みより前に生成した論点（状態を持たない）
    const { status: _status, ...legacyQuestion } = evaluationQuestion;
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([legacyQuestion])
    );
    renderPanel();
    const row = await findQuestionRow("評価への納得感");

    expect(within(row).getByText("公開中")).toBeInTheDocument();
    expect(
      within(row).queryByRole("button", { name: /を公開する$/ })
    ).toBeNull();
    expect(
      within(row).queryByRole("button", { name: /を削除する$/ })
    ).toBeNull();
  });

  test("生成した論点が下書きになり、公開するまで参加者に表示されないことを、生成ボタンのそばで伝える", async () => {
    renderPanel();

    expect(
      await screen.findByText(
        /生成した論点は下書きになり、公開するまで参加者には表示されません/
      )
    ).toBeInTheDocument();
  });

  test("確認ダイアログで「公開する」を押すと、その論点を公開して一覧を読み直す", async () => {
    // 前提: 公開後の一覧では、在宅と出社の論点が公開中になる
    vi.mocked(apiClient.publishQuestion).mockResolvedValue(
      ok({
        message: "Question published successfully",
        failedWithdrawalQuestionIds: [],
      })
    );
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openPublishDialog(user, "在宅と出社の両立");
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([{ ...workStyleQuestion, status: "published" }, evaluationQuestion])
    );

    // 検証: 公開すると参加者に表示され、削除できなくなることを確認ダイアログで伝える
    expect(
      within(dialog).getByText(/在宅勤務と出社をどう両立させればよいだろうか？/)
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/削除できなくなります/)
    ).toBeInTheDocument();
    // 検証: 生成済みの「その他の意見」は自動では作り直されないことを伝える
    expect(
      within(dialog).getByText(/「その他の意見」を作り直す/)
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "公開する" }));

    // 検証: 押した論点を公開し、ダイアログを閉じて、読み直した一覧で公開中になる
    expect(apiClient.publishQuestion).toHaveBeenCalledWith(
      theme._id,
      workStyleQuestion._id
    );
    const row = await findQuestionRow("在宅と出社の両立");
    expect(await within(row).findByText("公開中")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("確認ダイアログで「キャンセル」を押すと、公開しない", async () => {
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openPublishDialog(user, "在宅と出社の両立");

    await user.click(
      within(dialog).getByRole("button", { name: "キャンセル" })
    );

    expect(apiClient.publishQuestion).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("公開に失敗したときは、ダイアログにエラーを表示し、論点は下書きのまま残す", async () => {
    vi.mocked(apiClient.publishQuestion).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openPublishDialog(user, "在宅と出社の両立");

    await user.click(within(dialog).getByRole("button", { name: "公開する" }));

    expect(
      await within(dialog).findByText("重要論点の公開に失敗しました。")
    ).toBeInTheDocument();
    expect(
      within(await findQuestionRow("在宅と出社の両立")).getByText("下書き")
    ).toBeInTheDocument();
  });

  test("公開がサーバーの決まりで断られたとき（409）は、サーバーが返した理由を表示する", async () => {
    // 前提: 以前の削除が途中で止まった論点を、公開しようとした
    vi.mocked(apiClient.publishQuestion).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "この重要論点は削除の途中です。削除をやり直してください。",
          409
        )
      )
    );
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openPublishDialog(user, "在宅と出社の両立");

    await user.click(within(dialog).getByRole("button", { name: "公開する" }));

    expect(
      await within(dialog).findByText(
        "この重要論点は削除の途中です。削除をやり直してください。"
      )
    ).toBeInTheDocument();
  });
});

describe("SharpQuestionsPanel で別のテーマから戻ったとき（issue #272）", () => {
  const benefitsThemeId = "650000000000000000000002";

  test("前に始めた削除の応答が後から届いても、戻った後に開いた確認ダイアログを上書きしない", async () => {
    // 前提: 働き方のテーマで削除を始め、応答が届く前に別のテーマへ移ってから戻る
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) =>
        ok(themeId === benefitsThemeId ? [] : [workStyleQuestion])
    );
    let failDeletion: () => void = () => {};
    vi.mocked(apiClient.deleteQuestion).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          failDeletion = () =>
            resolve(
              err(
                new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500)
              )
            );
        })
    );
    const user = userEvent.setup();
    const { rerender } = renderPanel();
    const row = await findQuestionRow("在宅と出社の両立");
    await user.click(
      within(row).getByRole("button", {
        name: "「在宅と出社の両立」を削除する",
      })
    );
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "削除する",
      })
    );
    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsThemeId} />
      </MemoryRouter>
    );
    await screen.findByText("まだ重要論点が生成されていません");
    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={theme._id} />
      </MemoryRouter>
    );

    // 戻った後に、同じ論点の公開の確認ダイアログを開く
    await user.click(
      within(await findQuestionRow("在宅と出社の両立")).getByRole("button", {
        name: "「在宅と出社の両立」を公開する",
      })
    );
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      failDeletion();
    });

    // 検証: 開いている公開の確認ダイアログは、前の削除の失敗で書き換わらない
    expect(within(dialog).getByText("重要論点を公開")).toBeInTheDocument();
    expect(
      within(dialog).queryByText("重要論点の削除に失敗しました。")
    ).not.toBeInTheDocument();
  });
});

describe("SharpQuestionsPanel の論点の取り下げ（issue #272）", () => {
  /** 管理者が取り下げた論点 */
  const withdrawnQuestion: Question = {
    _id: "650000000000000000000013",
    themeId: theme._id,
    tagLine: "評価面談の廃止",
    questionText: "評価面談を廃止するべきだろうか？",
    status: "withdrawn",
    withdrawal: {
      reason: "ほかの論点と内容が重なっているため",
      // 日本時間の 2026年12月1日 10時
      withdrawnAt: "2026-12-01T01:00:00.000Z",
    },
    createdAt: "2026-11-12T09:00:00.000Z",
    updatedAt: "2026-12-01T01:00:00.000Z",
  };

  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
    vi.mocked(apiClient.withdrawQuestion).mockReset();
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([workStyleQuestion, evaluationQuestion, withdrawnQuestion])
    );
  });

  /** 論点の行の取り下げボタンを押し、開いた確認ダイアログを返す */
  const openWithdrawDialog = async (
    user: ReturnType<typeof userEvent.setup>,
    tagLine: string
  ) => {
    const row = await findQuestionRow(tagLine);
    await user.click(
      within(row).getByRole("button", { name: `「${tagLine}」を取り下げる` })
    );
    return screen.findByRole("dialog");
  };

  test("公開中の論点だけに「取り下げる」を出す", async () => {
    renderPanel();

    expect(
      within(await findQuestionRow("評価への納得感")).getByRole("button", {
        name: "「評価への納得感」を取り下げる",
      })
    ).toBeInTheDocument();
    expect(
      within(await findQuestionRow("在宅と出社の両立")).queryByRole("button", {
        name: /を取り下げる$/,
      })
    ).toBeNull();
    expect(
      within(await findQuestionRow("評価面談の廃止")).queryByRole("button", {
        name: /を取り下げる$/,
      })
    ).toBeNull();
  });

  test("理由を書いて「取り下げる」を押すと、その理由で取り下げて一覧を読み直す", async () => {
    vi.mocked(apiClient.withdrawQuestion).mockResolvedValue(
      ok({ message: "Question withdrawn successfully" })
    );
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openWithdrawDialog(user, "評価への納得感");

    // 検証: 取り下げても論点と記録が残り、参加者に理由が表示されることを伝える
    expect(
      within(dialog).getByText(
        /評価への納得感を高めるにはどうすればよいだろうか？/
      )
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/参加者に表示されます/)
    ).toBeInTheDocument();
    // 検証: 生成済みの「その他の意見」は自動では作り直されないことを伝える
    expect(
      within(dialog).getByText(/「その他の意見」を作り直す/)
    ).toBeInTheDocument();

    await user.type(
      within(dialog).getByLabelText("取り下げの理由"),
      "ほかの論点と内容が重なっているため"
    );
    vi.mocked(apiClient.getQuestionsByTheme).mockClear();
    await user.click(
      within(dialog).getByRole("button", { name: "取り下げる" })
    );

    expect(apiClient.withdrawQuestion).toHaveBeenCalledWith(
      theme._id,
      evaluationQuestion._id,
      "ほかの論点と内容が重なっているため"
    );
    expect(apiClient.getQuestionsByTheme).toHaveBeenCalledWith(theme._id);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("理由が空白だけのときは、「取り下げる」を押せない", async () => {
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openWithdrawDialog(user, "評価への納得感");

    await user.type(within(dialog).getByLabelText("取り下げの理由"), "   ");

    expect(
      within(dialog).getByRole("button", { name: "取り下げる" })
    ).toBeDisabled();
  });

  test("取り下げに失敗したときは、ダイアログにエラーを表示し、書いた理由を残す", async () => {
    vi.mocked(apiClient.withdrawQuestion).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openWithdrawDialog(user, "評価への納得感");
    await user.type(
      within(dialog).getByLabelText("取り下げの理由"),
      "ほかの論点と内容が重なっているため"
    );

    await user.click(
      within(dialog).getByRole("button", { name: "取り下げる" })
    );

    expect(
      await within(dialog).findByText("重要論点の取り下げに失敗しました。")
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("取り下げの理由")).toHaveValue(
      "ほかの論点と内容が重なっているため"
    );
  });

  test("取り下げがサーバーの決まりで断られたとき（409）は、サーバーが返した理由を表示する", async () => {
    // 前提: 別の管理者が、同じ論点を先に取り下げていた
    vi.mocked(apiClient.withdrawQuestion).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "この重要論点はすでに取り下げられています。",
          409
        )
      )
    );
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openWithdrawDialog(user, "評価への納得感");
    await user.type(
      within(dialog).getByLabelText("取り下げの理由"),
      "ほかの論点と内容が重なっているため"
    );

    await user.click(
      within(dialog).getByRole("button", { name: "取り下げる" })
    );

    expect(
      await within(dialog).findByText(
        "この重要論点はすでに取り下げられています。"
      )
    ).toBeInTheDocument();
  });

  test("取り下げた論点は「取り下げ済み」と、取り下げの理由・日付を表示し、生成ボタンを押せない", async () => {
    renderPanel();
    const row = await findQuestionRow("評価面談の廃止");

    expect(within(row).getByText("取り下げ済み")).toBeInTheDocument();
    expect(
      within(row).getByText(/ほかの論点と内容が重なっているため/)
    ).toBeInTheDocument();
    expect(within(row).getByText(/2026年12月1日/)).toBeInTheDocument();
    expect(
      within(row).getByRole("button", {
        name: "「評価面談の廃止」の論点まとめを更新する",
      })
    ).toBeDisabled();
  });
});

describe("SharpQuestionsPanel の重要論点の作り直し（issue #293）", () => {
  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
    vi.mocked(apiClient.generateQuestions).mockReset();
    vi.mocked(apiClient.generateQuestions).mockResolvedValue(
      ok({
        message: "Sharp questions regenerated successfully.",
        savedCount: 6,
        replacedDraftCount: 1,
      })
    );
  });

  test("論点が無いときは「生成する」を出し、確認なしで生成する", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(ok([]));
    const user = userEvent.setup();
    renderPanel();

    await user.click(await findEnabledGenerateButton("生成する"));

    expect(apiClient.generateQuestions).toHaveBeenCalledWith(theme._id);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("論点があるときは「作り直す」だけを出し、「さらに生成する」は出さない", async () => {
    renderPanel();

    expect(
      await screen.findByRole("button", { name: "作り直す" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "さらに生成する" })
    ).not.toBeInTheDocument();
  });

  test("下書きがあるときは、置き換わる下書きの数を確認ダイアログで伝えてから作り直し、一覧を読み直す", async () => {
    // 前提: 下書き1件（在宅と出社）と公開中1件（評価）がある。作り直すと新しい下書きに置き換わる
    const regeneratedQuestion: Question = {
      ...workStyleQuestion,
      _id: "650000000000000000000031",
      tagLine: "出社日の決め方",
      questionText: "出社する日を、チームでどう決めればよいだろうか？",
    };
    const user = userEvent.setup();
    renderPanel();
    await user.click(await findEnabledGenerateButton("作り直す"));

    // 検証: 生成する前に、下書き1件が置き換わり、公開中の論点は残ることを伝える
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/下書き 1 件/)).toBeInTheDocument();
    expect(
      within(dialog).getByText(/公開中の論点はそのまま残ります/)
    ).toBeInTheDocument();
    expect(apiClient.generateQuestions).not.toHaveBeenCalled();

    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([regeneratedQuestion, evaluationQuestion])
    );
    await user.click(within(dialog).getByRole("button", { name: "作り直す" }));

    // 検証: 作り直した後、ダイアログを閉じ、読み直した一覧で古い下書きが新しい論点に置き換わる
    expect(apiClient.generateQuestions).toHaveBeenCalledWith(theme._id);
    expect(await screen.findByText("出社日の決め方")).toBeInTheDocument();
    expect(screen.queryByText("在宅と出社の両立")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByText(/新しい論点 6 件.*置き換えた下書き 1 件/)
    ).toBeInTheDocument();
  });

  test("確認ダイアログで「キャンセル」を押すと、作り直さない", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(await findEnabledGenerateButton("作り直す"));
    const dialog = await screen.findByRole("dialog");

    await user.click(
      within(dialog).getByRole("button", { name: "キャンセル" })
    );

    expect(apiClient.generateQuestions).not.toHaveBeenCalled();
  });

  test("論点一覧を読み込むまでは、生成ボタンを押せない", async () => {
    // 前提: 論点一覧の応答がまだ届いていない
    vi.mocked(apiClient.getQuestionsByTheme).mockReturnValue(
      new Promise(() => {})
    );
    renderPanel();

    expect(
      await screen.findByRole("button", { name: "生成する" })
    ).toBeDisabled();
  });

  test("論点一覧の読み込みに失敗したら、生成ボタンを押せない", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    renderPanel();

    await screen.findByText("重要論点の読み込みに失敗しました。");
    expect(screen.getByRole("button", { name: "生成する" })).toBeDisabled();
  });

  test("生成中に別のテーマへ切り替えたら、切り替え後のテーマの生成ボタンを押せる", async () => {
    // 前提: 働き方のテーマの生成は、応答がまだ届いていない
    const benefitsThemeId = "650000000000000000000002";
    vi.mocked(apiClient.getQuestionsByTheme).mockImplementation(
      async (themeId) =>
        ok(themeId === benefitsThemeId ? [] : [evaluationQuestion])
    );
    vi.mocked(apiClient.generateQuestions).mockReturnValue(
      new Promise(() => {})
    );
    const user = userEvent.setup();
    const { rerender } = renderPanel();
    await user.click(await findEnabledGenerateButton("作り直す"));
    expect(screen.getByRole("button", { name: /生成中/ })).toBeDisabled();

    rerender(
      <MemoryRouter>
        <SharpQuestionsPanel themeId={benefitsThemeId} />
      </MemoryRouter>
    );

    // 検証: 切り替え後のテーマ（論点なし）の「生成する」が押せる
    expect(await findEnabledGenerateButton("生成する")).toBeEnabled();
  });

  test("下書きが無く公開中の論点だけのときは、確認なしで作り直す", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([evaluationQuestion])
    );
    const user = userEvent.setup();
    renderPanel();

    await user.click(await findEnabledGenerateButton("作り直す"));

    expect(apiClient.generateQuestions).toHaveBeenCalledWith(theme._id);
  });

  test("ほかの生成が進行中で断られたとき（409）は、サーバーが返した理由を表示する", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([evaluationQuestion])
    );
    vi.mocked(apiClient.generateQuestions).mockResolvedValue(
      err(
        new ApiError(
          ApiErrorType.UNKNOWN_ERROR,
          "このテーマの重要論点を生成中です。生成が終わってからやり直してください。",
          409
        )
      )
    );
    const user = userEvent.setup();
    renderPanel();

    await user.click(await findEnabledGenerateButton("作り直す"));

    expect(
      await screen.findByText(
        "このテーマの重要論点を生成中です。生成が終わってからやり直してください。"
      )
    ).toBeInTheDocument();
  });

  test("生成に失敗したときは、失敗したことを表示する", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([evaluationQuestion])
    );
    vi.mocked(apiClient.generateQuestions).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );
    const user = userEvent.setup();
    renderPanel();

    await user.click(await findEnabledGenerateButton("作り直す"));

    expect(
      await screen.findByText(/重要論点の生成に失敗しました。/)
    ).toBeInTheDocument();
  });
});

describe("SharpQuestionsPanel の公開と同時の取り下げ（issue #293）", () => {
  /** 状態を持たない以前の論点（公開中として扱う） */
  const { status: _status, ...legacyQuestion } = {
    ...evaluationQuestion,
    _id: "650000000000000000000013",
    tagLine: "部署をまたいだ相談",
    questionText:
      "部署をまたいだ相談をしやすくするにはどうすればよいだろうか？",
  };
  /** 取り下げた論点 */
  const withdrawnQuestion: Question = {
    ...evaluationQuestion,
    _id: "650000000000000000000014",
    tagLine: "評価面談の廃止",
    questionText: "評価面談を廃止するべきだろうか？",
    status: "withdrawn",
    withdrawal: {
      reason: "同じ内容の論点が別にあるため",
      withdrawnAt: "2026-12-01T01:00:00.000Z",
    },
  };

  beforeEach(() => {
    vi.mocked(apiClient.getQuestionLikeCounts).mockResolvedValue(ok({}));
    vi.mocked(apiClient.publishQuestion).mockReset();
    vi.mocked(apiClient.publishQuestion).mockResolvedValue(
      ok({
        message: "Question published successfully",
        failedWithdrawalQuestionIds: [],
      })
    );
    // 前提: 下書き1件（在宅と出社）、公開中1件（評価）、状態を持たない論点1件、取り下げた論点1件
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([
        workStyleQuestion,
        evaluationQuestion,
        legacyQuestion,
        withdrawnQuestion,
      ])
    );
  });

  /** 下書き（在宅と出社）の公開ボタンを押し、開いた確認ダイアログを返す */
  const openPublishDialog = async (
    user: ReturnType<typeof userEvent.setup>
  ) => {
    const row = await findQuestionRow("在宅と出社の両立");
    await user.click(
      within(row).getByRole("button", {
        name: "「在宅と出社の両立」を公開する",
      })
    );
    return screen.findByRole("dialog");
  };

  test("公開中の論点（状態を持たない論点を含む）だけを、取り下げる候補として未選択で並べる", async () => {
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openPublishDialog(user);

    const checkboxes = within(dialog).getAllByRole("checkbox");
    expect(
      checkboxes.map((checkbox) => checkbox.getAttribute("aria-label"))
    ).toEqual([
      "「評価への納得感を高めるにはどうすればよいだろうか？」を取り下げる",
      "「部署をまたいだ相談をしやすくするにはどうすればよいだろうか？」を取り下げる",
    ]);
    for (const checkbox of checkboxes) {
      expect(checkbox).not.toBeChecked();
    }
  });

  test("取り下げる論点を選ばなければ、公開だけを行う", async () => {
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openPublishDialog(user);

    await user.click(within(dialog).getByRole("button", { name: "公開する" }));

    expect(apiClient.publishQuestion).toHaveBeenCalledWith(
      theme._id,
      workStyleQuestion._id
    );
  });

  test("取り下げる論点を選んだら、理由を書くまで公開できず、書いたら選んだ論点と理由を送る", async () => {
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openPublishDialog(user);

    await user.click(
      within(dialog).getByRole("checkbox", {
        name: "「評価への納得感を高めるにはどうすればよいだろうか？」を取り下げる",
      })
    );

    // 検証: 理由が空のあいだは公開ボタンを押せない
    const publishButton = within(dialog).getByRole("button", {
      name: "公開する",
    });
    expect(publishButton).toBeDisabled();

    await user.type(
      within(dialog).getByLabelText("取り下げの理由"),
      "論点を作り直したため"
    );
    await user.click(publishButton);

    expect(apiClient.publishQuestion).toHaveBeenCalledWith(
      theme._id,
      workStyleQuestion._id,
      { questionIds: [evaluationQuestion._id], reason: "論点を作り直したため" }
    );
  });

  test("公開した後の取り下げに失敗した論点があれば、個別に取り下げ直すよう伝える", async () => {
    vi.mocked(apiClient.publishQuestion).mockResolvedValue(
      ok({
        message: "Question published successfully",
        failedWithdrawalQuestionIds: [evaluationQuestion._id],
      })
    );
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openPublishDialog(user);
    await user.click(
      within(dialog).getByRole("checkbox", {
        name: "「評価への納得感を高めるにはどうすればよいだろうか？」を取り下げる",
      })
    );
    await user.type(
      within(dialog).getByLabelText("取り下げの理由"),
      "論点を作り直したため"
    );

    await user.click(within(dialog).getByRole("button", { name: "公開する" }));

    // 検証: 公開はできたが、評価の論点の取り下げに失敗したことを、論点の文とともに伝える
    expect(
      await screen.findByText(
        /次の論点の取り下げに失敗しました.*評価への納得感を高めるにはどうすればよいだろうか？/
      )
    ).toBeInTheDocument();
  });

  test("公開中の論点が無ければ、取り下げる候補を出さない", async () => {
    vi.mocked(apiClient.getQuestionsByTheme).mockResolvedValue(
      ok([workStyleQuestion, withdrawnQuestion])
    );
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openPublishDialog(user);

    expect(within(dialog).queryAllByRole("checkbox")).toEqual([]);
  });
});
