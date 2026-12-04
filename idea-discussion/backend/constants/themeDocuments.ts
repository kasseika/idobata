/**
 * テーマの参考資料に関する定数（issue #200）
 *
 * 目的: 管理者がテーマに添付する参考資料の、対応形式と上限を一か所で定義する。
 * 注意: 参考資料の全文を、チャットの毎ターンでシステムプロンプトの直後に渡す。
 *       合計文字数の上限は、LLM のコンテキスト長と1ターンあたりのコストを抑えるためのもの。
 */

/** 対応している参考資料の形式（拡張子から判定する） */
export const THEME_DOCUMENT_FILE_TYPES = ["pdf", "docx", "txt", "md"] as const;

/** 参考資料の形式 */
export type ThemeDocumentFileType = (typeof THEME_DOCUMENT_FILE_TYPES)[number];

/** アップロードできる1ファイルの最大サイズ（5MB） */
export const MAX_THEME_DOCUMENT_FILE_SIZE = 5 * 1024 * 1024;

/** 1テーマに登録できる参考資料のテキストの合計文字数 */
export const MAX_THEME_DOCUMENT_TOTAL_CHARS = 100_000;

/**
 * 型ガード: 値が対応している参考資料の形式かを判定する
 */
export const isThemeDocumentFileType = (
  value: unknown
): value is ThemeDocumentFileType =>
  typeof value === "string" &&
  (THEME_DOCUMENT_FILE_TYPES as readonly string[]).includes(value);

/**
 * 参考資料のテキストの文字数を数える
 *
 * 注意: 上限（MAX_THEME_DOCUMENT_TOTAL_CHARS）の判定と表示に使う。
 *       絵文字などのサロゲートペアを2文字と数えないよう、コードポイント単位で数える
 */
export const countThemeDocumentChars = (text: string): number =>
  Array.from(text).length;
