/**
 * 重要論点の散布図のセクションのテスト（issue #301）
 *
 * 目的: クラスタリング方式で作った重要論点の散布図を、管理者が次のように確かめられることを検証する。
 *       - 意見ごとに点を描き、論点になったまとまりは論点の番号を添えて色で、論点にしなかったまとまりは灰色で描く
 *       - 凡例（表）に、論点の文・状態・意見の件数・書き手の人数を出し、論点にしなかった理由（下限）を示す
 *       - 点にカーソルを合わせると、意見の文を出す
 *       - 最小寄与人数で意見の文を隠すテーマでは、そのことを伝え、文を出さない
 *       - 記録が無ければ、クラスタリング方式で作ると表示されることを案内する
 *       - 論点のセットが変わったら（reloadKey が変わったら）読み込み直す
 * 前提: apiClient はモックする。結果は neverthrow の Result で返す。
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { err, ok } from "neverthrow";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import { ApiError, ApiErrorType } from "../../services/api/apiError";
import type { QuestionClusterMap } from "../../services/api/types";
import QuestionClusterMapSection from "./QuestionClusterMapSection";

vi.mock("../../services/api/apiClient", () => ({
  apiClient: { getQuestionClusterMap: vi.fn() },
}));

const themeId = "650000000000000000000001";

/** 本数の話題（論点・下書き）・運賃の話題（論点・破棄済み）・小さな話題（論点にしなかった） */
const busTownMap: QuestionClusterMap = {
  createdAt: "2026-12-01T10:00:00.000Z",
  embeddingModel: "openai/text-embedding-3-small",
  threshold: { kind: "opinions", min: 3 },
  opinionTextsHidden: false,
  clusters: [
    {
      label: 0,
      problemCount: 3,
      writerCount: 2,
      question: {
        kind: "exists",
        id: "650000000000000000000011",
        questionText: "どうすれば、通院に使えるバスの便を保てるか？",
        status: "draft",
      },
    },
    {
      label: 1,
      problemCount: 3,
      writerCount: 3,
      question: { kind: "deleted" },
    },
    { label: 2, problemCount: 1, writerCount: 1, question: { kind: "none" } },
  ],
  points: [
    { x: 1, y: 2, label: 0, text: "バスの本数が少なく通院に困る。" },
    { x: 1.5, y: 2.5, label: 0, text: "夕方の便がなく買い物に行けない。" },
    { x: 1.2, y: 1.8, label: 0, text: "土日の便が少ない。" },
    { x: -3, y: 0, label: 1, text: "運賃が高く通学の負担が重い。" },
    { x: -2.5, y: 0.5, label: 1, text: "運賃の割引が分かりにくい。" },
    { x: -2.8, y: -0.3, label: 1, text: "ICカードが使えない。" },
    { x: 4, y: -2, label: 2, text: null },
  ],
};

/** 散布図の点（意見ごとの circle）を取り出す */
const opinionPoints = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("circle[data-opinion-point]"));

describe("QuestionClusterMapSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(
      ok(busTownMap)
    );
  });

  test("意見ごとに点を描き、論点になったまとまりには番号を添える", async () => {
    const { container } = render(
      <QuestionClusterMapSection themeId={themeId} reloadKey={0} />
    );

    expect(
      await screen.findByRole("img", { name: /意見 7 件の散布図/ })
    ).toBeInTheDocument();
    expect(opinionPoints(container)).toHaveLength(7);
    // 論点になったまとまりは1つ（論点1）。中心に番号を描く
    expect(container.querySelectorAll("[data-cluster-badge]")).toHaveLength(1);
    expect(apiClient.getQuestionClusterMap).toHaveBeenCalledWith(themeId);
  });

  test("論点になったまとまりは色で、論点にしなかった・破棄されたまとまりは灰色で描く", async () => {
    const { container } = render(
      <QuestionClusterMapSection themeId={themeId} reloadKey={0} />
    );
    await screen.findByRole("img", { name: /散布図/ });

    const fillOf = (label: number) =>
      opinionPoints(container)
        .filter((point) => point.getAttribute("data-label") === String(label))
        .map((point) => point.getAttribute("fill"));
    const [busColor] = fillOf(0);
    const [smallTopicColor] = fillOf(2);
    expect(fillOf(1)).toEqual([
      smallTopicColor,
      smallTopicColor,
      smallTopicColor,
    ]);
    expect(busColor).not.toBe(smallTopicColor);
  });

  test("凡例の表に、論点の文・状態・件数・人数と、論点にしなかった理由を出す", async () => {
    render(<QuestionClusterMapSection themeId={themeId} reloadKey={0} />);

    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("論点1");
    expect(rows[0]).toHaveTextContent(
      "どうすれば、通院に使えるバスの便を保てるか？"
    );
    expect(rows[0]).toHaveTextContent("下書き");
    expect(rows[0]).toHaveTextContent("3件");
    expect(rows[0]).toHaveTextContent("2人");
    expect(rows[1]).toHaveTextContent("論点を作ったが、破棄された");
    expect(rows[2]).toHaveTextContent(
      "論点にしなかった（意見が3件に届かない）"
    );
  });

  test("書き手が分からない意見（インポート由来など）だけのまとまりは、書き手を「0人」ではなく「不明」と出す", async () => {
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(
      ok({
        ...busTownMap,
        clusters: busTownMap.clusters.map((cluster) => ({
          ...cluster,
          writerCount: 0,
        })),
      })
    );

    render(<QuestionClusterMapSection themeId={themeId} reloadKey={0} />);

    const table = await screen.findByRole("table");
    const [firstRow] = within(table).getAllByRole("row").slice(1);
    expect(firstRow).toHaveTextContent("不明");
    expect(firstRow).not.toHaveTextContent("0人");
  });

  test("書き手の人数で数えるテーマでは、論点にしなかった理由を書き手の人数で示す", async () => {
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(
      ok({ ...busTownMap, threshold: { kind: "writers", min: 5 } })
    );

    render(<QuestionClusterMapSection themeId={themeId} reloadKey={0} />);

    expect(
      await screen.findByText("論点にしなかった（書き手が5人に届かない）")
    ).toBeInTheDocument();
  });

  test("点にカーソルを合わせると、意見の文を出す", async () => {
    const { container } = render(
      <QuestionClusterMapSection themeId={themeId} reloadKey={0} />
    );
    await screen.findByRole("img", { name: /散布図/ });

    // 本数の話題（label 0）の点に順に合わせ、出た文を集める（描く順には依存しない）
    const busTexts = opinionPoints(container)
      .filter((point) => point.getAttribute("data-label") === "0")
      .map((point) => {
        fireEvent.mouseEnter(point);
        return screen.getByRole("tooltip").textContent;
      });

    expect(busTexts).toHaveLength(3);
    for (const text of [
      "バスの本数が少なく通院に困る。",
      "夕方の便がなく買い物に行けない。",
      "土日の便が少ない。",
    ]) {
      expect(busTexts.some((tooltip) => tooltip?.includes(text))).toBe(true);
    }
    // 論点のまとまりの名前も出す
    expect(busTexts.every((tooltip) => tooltip?.includes("論点1"))).toBe(true);
  });

  test("削除された意見の点に合わせると、削除されたことを出す", async () => {
    const { container } = render(
      <QuestionClusterMapSection themeId={themeId} reloadKey={0} />
    );
    await screen.findByRole("img", { name: /散布図/ });

    const deletedOpinion = opinionPoints(container).find(
      (point) => point.getAttribute("data-label") === "2"
    );
    if (!deletedOpinion) throw new Error("小さな話題の点がありません");
    fireEvent.mouseEnter(deletedOpinion);

    expect(screen.getByRole("tooltip")).toHaveTextContent("削除された意見");
  });

  test("意見の文を隠すテーマでは、そのことを伝え、点に合わせても文を出さない", async () => {
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(
      ok({
        ...busTownMap,
        opinionTextsHidden: true,
        points: busTownMap.points.map((point) => ({ ...point, text: null })),
      })
    );
    const { container } = render(
      <QuestionClusterMapSection themeId={themeId} reloadKey={0} />
    );

    expect(
      await screen.findByText(
        /最小寄与人数を設定したテーマのため、意見の文は表示しません/
      )
    ).toBeInTheDocument();
    fireEvent.mouseEnter(opinionPoints(container)[0]);
    expect(screen.getByRole("tooltip")).not.toHaveTextContent(
      "バスの本数が少なく通院に困る。"
    );
  });

  test("記録が無ければ、クラスタリング方式で作ると表示されることを案内する", async () => {
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(ok(null));

    render(<QuestionClusterMapSection themeId={themeId} reloadKey={0} />);

    expect(
      await screen.findByText(/クラスタリング方式で重要論点を作ると/)
    ).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  test("読み込みに失敗したら、失敗したことを伝える", async () => {
    vi.mocked(apiClient.getQuestionClusterMap).mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "サーバーエラー", 500))
    );

    render(<QuestionClusterMapSection themeId={themeId} reloadKey={0} />);

    expect(
      await screen.findByText("意見の散布図の読み込みに失敗しました。")
    ).toBeInTheDocument();
  });

  test("論点のセットが変わったら（reloadKey が変わったら）読み込み直す", async () => {
    const { rerender } = render(
      <QuestionClusterMapSection themeId={themeId} reloadKey={0} />
    );
    await screen.findByRole("img", { name: /散布図/ });

    rerender(<QuestionClusterMapSection themeId={themeId} reloadKey={1} />);

    await vi.waitFor(() =>
      expect(apiClient.getQuestionClusterMap).toHaveBeenCalledTimes(2)
    );
  });
});
