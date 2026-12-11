/**
 * WithdrawnQuestionsSection のテスト
 *
 * 目的: テーマ詳細ページで、管理者が取り下げた重要論点を表示する部品の内容を検証する（issue #272）。
 *       - 取り下げた論点が1件以上あるとき、見出しと、論点ごとの文・取り下げの理由・取り下げた日付を表示すること
 *       - 各論点から、読むだけの論点のページへ移れること
 *       - 取り下げた論点が0件のとき（またはテーマが見せない設定のとき）は何も表示しないこと
 * 前提: 取り下げた日付は日本時間の日付で表示する。
 */

import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockProvider } from "../../contexts/MockContext";
import WithdrawnQuestionsSection from "./WithdrawnQuestionsSection";

const themeId = "650000000000000000000001";

/** 管理者が取り下げた論点 */
const withdrawnQuestions = [
  {
    _id: "650000000000000000000104",
    tagLine: "避難所の住民運営",
    questionText: "避難所の運営を住民だけに任せるべきだろうか？",
    withdrawal: {
      reason: "ほかの論点と内容が重なっているため",
      // 日本時間の 2026年12月1日 10時
      withdrawnAt: "2026-12-01T01:00:00.000Z",
    },
  },
];

describe("WithdrawnQuestionsSection", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  /** 取り下げた論点を指定して表示する */
  const renderSection = (questions: typeof withdrawnQuestions) => {
    act(() => {
      root.render(
        <MemoryRouter>
          <MockProvider>
            <WithdrawnQuestionsSection
              themeId={themeId}
              questions={questions}
            />
          </MockProvider>
        </MemoryRouter>
      );
    });
  };

  it("取り下げた論点の件数・論点の文・理由・取り下げた日付を表示すること", () => {
    renderSection(withdrawnQuestions);

    expect(container.textContent).toContain("管理者が取り下げた論点（1件）");
    expect(container.textContent).toContain("避難所の住民運営");
    expect(container.textContent).toContain(
      "避難所の運営を住民だけに任せるべきだろうか？"
    );
    expect(container.textContent).toContain(
      "ほかの論点と内容が重なっているため"
    );
    expect(container.textContent).toContain("2026年12月1日");
  });

  it("取り下げた論点から、その論点のページへ移れること", () => {
    renderSection(withdrawnQuestions);

    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe(
      `/themes/${themeId}/questions/650000000000000000000104`
    );
  });

  it("取り下げた論点が0件のとき、何も表示しないこと", () => {
    renderSection([]);

    expect(container.textContent).toBe("");
  });
});
