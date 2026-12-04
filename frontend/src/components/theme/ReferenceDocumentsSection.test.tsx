/**
 * ReferenceDocumentsSection のテスト（issue #200）
 *
 * 目的: テーマ詳細ページで、参加者がテーマの参考資料を読める部品の振る舞いを検証する。
 *       - 資料があるとき、見出し「参考資料（n件）」と、資料名・要約を表示すること
 *       - ソースガイドがまだない資料は、要約の代わりに準備中であることを表示すること
 *       - 資料が0件のとき、または取得に失敗したときは、何も表示しないこと
 *       - 資料を押すとドロワーが開き、ソースガイド（要約・主なトピック）を表示すること
 *       - 「全文」に切り替えると、資料の本文を取得して表示すること。取得に失敗したらその旨を表示すること
 * 前提: apiClient はモックする。ドロワーは document.body に描画されるため、document.body から探す。
 */
import { err, ok } from "neverthrow";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getReferenceDocuments: vi.fn(),
  getReferenceDocument: vi.fn(),
}));

vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    getReferenceDocuments: mocks.getReferenceDocuments,
    getReferenceDocument: mocks.getReferenceDocument,
  },
}));
// PC の幅（ドロワーを右から出す）として扱う
vi.mock("../../hooks/useMediaQuery", () => ({
  useMediaQuery: () => true,
}));

import { ApiError, ApiErrorType } from "../../services/api/apiError";
import ReferenceDocumentsSection from "./ReferenceDocumentsSection";

const THEME_ID = "650000000000000000000001";

/** ソースガイドが生成済みの資料（就業規則） */
const workRules = {
  _id: "650000000000000000000101",
  fileName: "就業規則.md",
  fileType: "md" as const,
  charCount: 19,
  updatedAt: "2026-12-02T09:00:00.000Z",
  sourceGuide: {
    summary: "在宅勤務の日数と申請の方法を定めた規程です。",
    topics: ["在宅勤務の日数", "申請の方法"],
  },
};

/** ソースガイドがまだない資料（昨年度の経緯） */
const history = {
  _id: "650000000000000000000102",
  fileName: "昨年度の経緯.pdf",
  fileType: "pdf" as const,
  charCount: 29,
  updatedAt: "2026-12-01T10:00:00.000Z",
  sourceGuide: null,
};

/** 非同期の取得が終わるまで待つ */
const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

/** 文字列を含むボタンを document.body から探す */
const findButton = (text: string) =>
  Array.from(document.body.querySelectorAll("button")).find((button) =>
    button.textContent?.includes(text)
  );

describe("ReferenceDocumentsSection", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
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

  const renderSection = async () => {
    act(() => {
      root.render(<ReferenceDocumentsSection themeId={THEME_ID} />);
    });
    await flush();
  };

  it("資料があるとき、見出しと資料名・要約を表示し、ソースガイドがまだない資料は準備中と表示すること", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(
      ok({ documents: [workRules, history] })
    );

    await renderSection();

    expect(mocks.getReferenceDocuments).toHaveBeenCalledWith(THEME_ID);
    expect(container.textContent).toContain("参考資料（2件）");
    expect(container.textContent).toContain("就業規則.md");
    expect(container.textContent).toContain(
      "在宅勤務の日数と申請の方法を定めた規程です。"
    );
    expect(container.textContent).toContain("昨年度の経緯.pdf");
    expect(container.textContent).toContain("要約を準備しています");
  });

  it("資料が0件のとき、何も表示しないこと", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(ok({ documents: [] }));

    await renderSection();

    expect(container.textContent).toBe("");
  });

  it("取得に失敗したとき、何も表示しないこと", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "Internal Server Error"))
    );

    await renderSection();

    expect(container.textContent).toBe("");
  });

  it("資料を押すとドロワーが開き、ソースガイドの要約と主なトピックを表示すること", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(
      ok({ documents: [workRules] })
    );
    await renderSection();

    act(() => {
      findButton("就業規則.md")?.click();
    });
    await flush();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("就業規則.md");
    expect(dialog?.textContent).toContain(
      "在宅勤務の日数と申請の方法を定めた規程です。"
    );
    expect(dialog?.textContent).toContain("在宅勤務の日数");
    expect(dialog?.textContent).toContain("申請の方法");
  });

  it("「全文」に切り替えると、資料の本文を取得して表示すること", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(
      ok({ documents: [workRules] })
    );
    mocks.getReferenceDocument.mockResolvedValue(
      ok({ ...workRules, text: "在宅勤務は週2日まで認められています。" })
    );
    await renderSection();
    act(() => {
      findButton("就業規則.md")?.click();
    });
    await flush();

    act(() => {
      findButton("全文")?.click();
    });
    await flush();

    expect(mocks.getReferenceDocument).toHaveBeenCalledWith(
      THEME_ID,
      workRules._id
    );
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain(
      "在宅勤務は週2日まで認められています。"
    );
  });

  it("本文の取得に失敗したとき、その旨を表示すること", async () => {
    mocks.getReferenceDocuments.mockResolvedValue(
      ok({ documents: [workRules] })
    );
    mocks.getReferenceDocument.mockResolvedValue(
      err(new ApiError(ApiErrorType.SERVER_ERROR, "Internal Server Error"))
    );
    await renderSection();
    act(() => {
      findButton("就業規則.md")?.click();
    });
    await flush();

    act(() => {
      findButton("全文")?.click();
    });
    await flush();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("資料の本文を読み込めませんでした。");
  });
});
