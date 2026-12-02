/**
 * Sidebar のユニットテスト
 *
 * 目的: ログイン中のユーザーの役割に応じて、
 *       「ユーザー追加」へのリンクを出し分けることを検証する。
 */
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { useAuth } from "../../contexts/AuthContext";
import Sidebar from "./Sidebar";

vi.mock("../../contexts/AuthContext", () => ({
  useAuth: vi.fn(),
}));

/** 指定した役割のユーザーでログインしている状態にする */
const loginAs = (role: "admin" | "editor") => {
  vi.mocked(useAuth).mockReturnValue({
    user: {
      id: "user-1",
      name: "山田花子",
      email: "hanako@example.com",
      role,
    },
    token: "dummy-token",
    isAuthenticated: true,
    isLoading: false,
    login: vi.fn(),
    logout: vi.fn(),
  });
};

const renderSidebar = () =>
  render(
    <MemoryRouter>
      <Sidebar />
    </MemoryRouter>
  );

describe("Sidebar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("admin のユーザーには「ユーザー追加」のリンクが表示されること", () => {
    loginAs("admin");
    renderSidebar();

    expect(
      screen.getByRole("link", { name: "ユーザー追加" }).getAttribute("href")
    ).toBe("/users/new");
  });

  test("editor のユーザーには「ユーザー追加」のリンクが表示されないこと", () => {
    loginAs("editor");
    renderSidebar();

    // 共通のリンクは表示されている（描画自体は行われている）ことを確認する
    screen.getByRole("link", { name: "テーマ管理" });
    expect(screen.queryByRole("link", { name: "ユーザー追加" })).toBeNull();
  });
});
