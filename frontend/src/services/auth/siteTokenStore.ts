/**
 * ポータルのログイン状態（トークン）の保存場所
 *
 * 目的: サイト設定でログイン必須にしたポータルに入るためのトークンを localStorage に保存し、
 *       HTTP クライアント・Socket.IO クライアント・画面（useSyncExternalStore）から同じ状態を読めるようにする。
 * 状態:
 *   - token: ログイン中のトークン。ログインしていなければ null
 *   - serverRequiresLogin: API が 401 を返した（サーバーがログインを求めた）かどうか。
 *     画面を開いた後でログイン必須が ON になった場合も、ログイン画面に切り替えるために使う
 * 注意:
 *   - 管理画面と同じオリジンで動くため、管理画面のトークン（auth_token）とは別のキーに保存する
 *   - 参加者の識別に使う匿名 ID（utils/userIdManager.ts）とは別物である。トークンは「入場券」としてだけ使う
 *   - localStorage を使えない環境では例外がそのまま投げられる（暗黙に未ログイン扱いにしない）
 */

const STORAGE_KEY = "idobata_site_token";

/** ポータルのログイン状態 */
export type SiteSessionSnapshot = {
  token: string | null;
  serverRequiresLogin: boolean;
};

type Listener = () => void;

const listeners = new Set<Listener>();

// useSyncExternalStore は、状態が変わらない間は同じオブジェクトを返す必要があるため、
// 変化したときだけ新しいスナップショットを作る
let snapshot: SiteSessionSnapshot = {
  token: localStorage.getItem(STORAGE_KEY),
  serverRequiresLogin: false,
};

/** 状態を更新し、購読者に知らせる */
const update = (next: SiteSessionSnapshot): void => {
  snapshot = next;
  for (const listener of listeners) {
    listener();
  }
};

export const siteTokenStore = {
  /** 今のログイン状態を返す */
  getSnapshot: (): SiteSessionSnapshot => snapshot,

  /** ログインに成功したトークンを保存する */
  saveToken: (token: string): void => {
    localStorage.setItem(STORAGE_KEY, token);
    update({ ...snapshot, token });
  },

  /** 利用者の操作でログアウトする */
  logout: (): void => {
    localStorage.removeItem(STORAGE_KEY);
    update({ ...snapshot, token: null });
  },

  /**
   * サーバーが 401（ログインが必要）を返したときに呼ぶ。
   * トークンが無効になったか、ログイン必須が ON になったため、トークンを消してログイン画面に切り替える
   */
  handleUnauthorized: (): void => {
    localStorage.removeItem(STORAGE_KEY);
    update({ token: null, serverRequiresLogin: true });
  },

  /**
   * 状態の変化を購読する
   *
   * @returns 購読を解除する関数
   */
  subscribe: (listener: Listener): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
