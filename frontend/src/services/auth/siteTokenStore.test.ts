/**
 * siteTokenStore のテスト
 *
 * 目的: ポータルのログイン状態（トークンと、サーバーがログインを求めたかどうか）を
 *       保存・削除し、変化を購読者に知らせることを検証する。
 * 前提: localStorage は jsdom のものを使う。モジュールの状態をテストごとに作り直すため、
 *       vi.resetModules() の後で動的に import する。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

/** 管理画面のトークンと同じオリジンの localStorage に入るため、キー名が別であることも確かめる */
const ADMIN_TOKEN_KEY = "auth_token";

const loadStore = async () => (await import("./siteTokenStore")).siteTokenStore;

describe("siteTokenStore", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  it("保存したトークンを読み出せ、ページを読み込み直しても残ること", async () => {
    const store = await loadStore();

    store.saveToken("token-of-portal-viewer");

    expect(store.getSnapshot().token).toBe("token-of-portal-viewer");
    // 読み込み直しを再現する
    vi.resetModules();
    const reloadedStore = await loadStore();
    expect(reloadedStore.getSnapshot().token).toBe("token-of-portal-viewer");
  });

  it("管理画面のトークン（auth_token）とは別の場所に保存し、上書きしないこと", async () => {
    localStorage.setItem(ADMIN_TOKEN_KEY, "token-of-office-admin");
    const store = await loadStore();

    store.saveToken("token-of-portal-viewer");
    store.logout();

    expect(localStorage.getItem(ADMIN_TOKEN_KEY)).toBe("token-of-office-admin");
  });

  it("ログアウトするとトークンを消し、購読者に知らせること", async () => {
    const store = await loadStore();
    store.saveToken("token-of-portal-viewer");
    const listener = vi.fn();
    store.subscribe(listener);

    store.logout();

    expect(store.getSnapshot().token).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("サーバーが 401 を返したら、トークンを消し、サーバーがログインを求めていると記録すること", async () => {
    // 前提: 画面を開いた後で、管理者がログイン必須を ON にした場合などに起きる
    const store = await loadStore();
    store.saveToken("token-of-expired-session");

    store.handleUnauthorized();

    expect(store.getSnapshot()).toEqual({
      token: null,
      serverRequiresLogin: true,
    });
  });

  it("状態が変わらない間は、同じスナップショットを返すこと", async () => {
    // 前提: React の useSyncExternalStore は、毎回別のオブジェクトが返ると再描画を繰り返す
    const store = await loadStore();

    expect(store.getSnapshot()).toBe(store.getSnapshot());
  });

  it("購読を解除すると、それ以降は知らせないこと", async () => {
    const store = await loadStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    unsubscribe();
    store.saveToken("token-of-portal-viewer");

    expect(listener).not.toHaveBeenCalled();
  });
});
