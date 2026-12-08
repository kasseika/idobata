/**
 * printReport（生成されたレポートの印刷）のテスト（issue #253）
 *
 * 目的: レポートのダウンロードボタンから、指定したレポートだけをブラウザの印刷にかけられることを検証する。
 *       - 印刷中だけ body に印刷対象（data-print-target）を設定し、印刷後に外すこと
 *       - イラスト要約の iframe は、印刷中だけ高さを中身に合わせ、印刷後に元へ戻すこと
 *         （iframe の高さが固定のままだと、はみ出した部分が印刷されないため）
 * 前提: jsdom には印刷も描画もないため、window.print をモックし、iframe の中身の高さは値を差し込む。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { printReport } from "./printReport";

describe("printReport", () => {
  let printSpy: ReturnType<typeof vi.fn>;
  let section: HTMLDivElement;

  beforeEach(() => {
    printSpy = vi.fn();
    vi.stubGlobal("print", printSpy);
    section = document.createElement("div");
    section.dataset.printSection = "illustration";
    document.body.appendChild(section);
  });

  afterEach(() => {
    section.remove();
    delete document.body.dataset.printTarget;
    vi.unstubAllGlobals();
  });

  /** 中身の高さを指定した iframe をイラスト要約の欄に置く */
  function appendIframe(contentHeight: number): HTMLIFrameElement {
    const iframe = document.createElement("iframe");
    iframe.style.height = "100%";
    section.appendChild(iframe);
    const contentDocument = iframe.contentDocument;
    if (!contentDocument) throw new Error("iframe の文書を取得できません");
    Object.defineProperty(contentDocument.documentElement, "scrollHeight", {
      value: contentHeight,
      configurable: true,
    });
    return iframe;
  }

  it("印刷中だけ、印刷対象のレポートを body に設定すること", () => {
    let targetWhilePrinting: string | undefined;
    printSpy.mockImplementation(() => {
      targetWhilePrinting = document.body.dataset.printTarget;
    });

    printReport("debate");

    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(targetWhilePrinting).toBe("debate");
    // 印刷ダイアログを閉じるまでは設定を残す（印刷を待たずに戻るブラウザがあるため）
    expect(document.body.dataset.printTarget).toBe("debate");

    window.dispatchEvent(new Event("afterprint"));
    expect(document.body.dataset.printTarget).toBeUndefined();
  });

  it("印刷中だけ、イラスト要約の iframe の高さを中身に合わせること", () => {
    const iframe = appendIframe(3000);
    let heightWhilePrinting = "";
    printSpy.mockImplementation(() => {
      heightWhilePrinting = iframe.style.height;
    });

    printReport("illustration");

    expect(heightWhilePrinting).toBe("3000px");

    window.dispatchEvent(new Event("afterprint"));
    expect(iframe.style.height).toBe("100%");
  });

  it("印刷を2回続けても、印刷後の片付けが1回ずつ行われること", () => {
    printReport("opinion");
    window.dispatchEvent(new Event("afterprint"));
    printReport("all");

    expect(document.body.dataset.printTarget).toBe("all");
    window.dispatchEvent(new Event("afterprint"));
    expect(document.body.dataset.printTarget).toBeUndefined();
  });
});
