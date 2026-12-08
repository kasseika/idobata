/**
 * 生成されたレポートの印刷（issue #253）
 *
 * 設問詳細ページの「生成されたレポート」にあるダウンロードボタンから、指定したレポートだけをブラウザの印刷にかける。
 * 利用者は印刷画面で「PDFとして保存」を選び、レポートをPDFとして保存する。
 *
 * 仕組み:
 * - 印刷中だけ body に data-print-target を設定する。印刷用CSS（src/index.css の @media print）が
 *   この値を見て、対象のレポートのカード（data-print-section）以外を隠し、折りたたんだ本文を全文表示する。
 * - イラスト要約は iframe で表示しており、iframe は高さを中身に合わせないと、はみ出した部分が印刷されない。
 *   そのため、印刷中だけ iframe の高さを中身の高さに合わせる。
 * - 印刷画面を閉じたとき（afterprint）に、body の設定と iframe の高さを元へ戻す。
 *   window.print() が印刷画面を閉じるまで戻らないとは限らないため、戻す処理は afterprint で行う。
 */

/** 印刷するレポート。"all" は生成されたレポートすべてを表す */
export type PrintTarget = "debate" | "opinion" | "illustration" | "all";

/** 1枚のカードが表すレポート（"all" を除く） */
export type PrintSection = Exclude<PrintTarget, "all">;

/**
 * 指定したレポートだけを、ブラウザの印刷にかける
 *
 * @param target 印刷するレポート
 * @throws イラスト要約の iframe の文書を読めない場合（中身の高さが分からず、印刷が途中で切れるため）
 */
export function printReport(target: PrintTarget): void {
  const restoreIframeHeights = fitIframesToContent();
  document.body.dataset.printTarget = target;

  window.addEventListener(
    "afterprint",
    () => {
      delete document.body.dataset.printTarget;
      restoreIframeHeights();
    },
    { once: true }
  );

  window.print();
}

/**
 * レポートのカードの中にある iframe の高さを、中身の高さに合わせる
 *
 * @returns 高さを元へ戻す関数
 */
function fitIframesToContent(): () => void {
  const iframes = Array.from(
    document.querySelectorAll<HTMLIFrameElement>("[data-print-section] iframe")
  );
  const originalHeights = iframes.map((iframe) => iframe.style.height);

  for (const iframe of iframes) {
    const contentDocument = iframe.contentDocument;
    if (!contentDocument) {
      throw new Error(
        "イラスト要約の iframe の文書を読めないため、印刷する高さを決められません"
      );
    }
    iframe.style.height = `${contentDocument.documentElement.scrollHeight}px`;
  }

  return () => {
    iframes.forEach((iframe, index) => {
      iframe.style.height = originalHeights[index];
    });
  };
}
