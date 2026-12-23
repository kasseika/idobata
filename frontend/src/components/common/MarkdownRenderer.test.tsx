/**
 * MarkdownRenderer のテスト
 *
 * 目的: Markdown に混ざった生の HTML を、rehype-raw（内部で parse5 を使う）で解釈し、
 *       rehype-sanitize で危険な要素を取り除いて表示することを確かめる。
 * 注意: parse5 のメジャー更新で HTML の解釈が変わったときに気づけるよう、
 *       表・入れ子のタグ・文字参照・script の除去を検証する。
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownRenderer } from "./MarkdownRenderer";

describe("MarkdownRenderer", () => {
  it("Markdown に混ざった生の HTML の表を、表として表示すること", () => {
    const { container } = render(
      <MarkdownRenderer
        markdown={
          "## 避難所の状況\n\n<table><tr><th>地区</th><th>人数</th></tr><tr><td>北町</td><td>12</td></tr></table>"
        }
      />
    );

    expect(container.querySelector("table")).not.toBeNull();
    // getByRole は見つからないと例外を投げるため、見つかったことの確認を兼ねる
    expect(screen.getByRole("cell", { name: "北町" }).tagName).toBe("TD");
    expect(screen.getByRole("columnheader", { name: "人数" }).tagName).toBe(
      "TH"
    );
  });

  it("入れ子のタグと文字参照を、そのままの意味で表示すること", () => {
    const { container } = render(
      <MarkdownRenderer
        markdown={
          "<p>夜道が<strong>とても<em>暗い</em></strong>&amp;危ない&nbsp;です</p>"
        }
      />
    );

    expect(container.querySelector("strong em")?.textContent).toBe("暗い");
    expect(container.textContent).toContain(
      "夜道がとても暗い&危ない\u00a0です"
    );
  });

  it("script 要素とイベント属性を取り除くこと", () => {
    const { container } = render(
      <MarkdownRenderer
        markdown={
          '<p onclick="alert(1)">商店街の意見</p><script>alert("x")</script>'
        }
      />
    );

    expect(screen.getByText("商店街の意見").tagName).toBe("P");
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("[onclick]")).toBeNull();
  });
});
