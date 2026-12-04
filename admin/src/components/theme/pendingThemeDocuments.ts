/**
 * 作成画面から編集画面へ引き渡す参考資料（issue #236）
 *
 * 目的: 参考資料の API はテーマIDを必要とするため、新規作成画面では資料を添付できない。
 *       そこで作成画面では資料を選ぶだけにし、作成後に開く編集画面（設定タブ）へ、
 *       画面遷移の state でファイルを引き渡す。添付は編集画面の参考資料パネルが行う。
 * 内容: 引き渡しの state の作り方と読み方、添付できるファイルの形式を、このモジュールだけが知る。
 * 注意: 遷移の state はページを再読み込みしても残る。読んだ側は、二重に添付しないよう state を消すこと。
 */

/**
 * 添付できるファイルの拡張子
 *
 * バックエンドの THEME_DOCUMENT_FILE_TYPES（idea-discussion/backend/constants/themeDocuments.ts）と同じにする。
 * バックエンドは拡張子で形式を判定する。
 */
const THEME_DOCUMENT_EXTENSIONS = ["pdf", "docx", "txt", "md"] as const;

/** ファイル入力の accept 属性に渡す、添付できる形式 */
export const ACCEPTED_THEME_DOCUMENT_EXTENSIONS = THEME_DOCUMENT_EXTENSIONS.map(
  (extension) => `.${extension}`
).join(",");

/**
 * 1ファイルの大きさの上限（バイト）
 *
 * バックエンドの MAX_THEME_DOCUMENT_FILE_SIZE と同じにする。
 */
const MAX_THEME_DOCUMENT_FILE_SIZE = 5 * 1024 * 1024;

/**
 * 資料を添付できない理由を返す（添付できるときは null）
 *
 * ファイル選択の accept 属性は絞り込みの目安にすぎず、「すべてのファイル」を選べば外せる。
 * テーマだけ作られて資料の添付が失敗するのを防ぐため、作成の前にここで確かめる。
 * 文字数の上限は、文字を取り出すまで分からないため、バックエンドが判定する。
 *
 * @param file - 選んだ資料
 */
export const findThemeDocumentProblem = (file: File): string | null => {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const isAcceptedExtension = THEME_DOCUMENT_EXTENSIONS.some(
    (accepted) => accepted === extension
  );
  if (!isAcceptedExtension) {
    return "PDF・Word（docx）・テキスト・Markdown の資料だけを添付できます。";
  }
  if (file.size > MAX_THEME_DOCUMENT_FILE_SIZE) {
    return `1ファイル${MAX_THEME_DOCUMENT_FILE_SIZE / 1024 / 1024}MBまでです。`;
  }
  return null;
};

/**
 * 選んだ資料のうち、添付できないものをファイル名と理由つきで説明する（すべて添付できるときは null）
 *
 * 作成画面の2つの入口（「空から作る」と「資料から作る」）で、同じ文面で作成を止めるために使う。
 *
 * @param files - 選んだ資料
 */
export const describeThemeDocumentProblems = (files: File[]): string | null => {
  const problems = files.flatMap((file) => {
    const problem = findThemeDocumentProblem(file);
    return problem === null ? [] : [`${file.name}: ${problem}`];
  });
  if (problems.length === 0) {
    return null;
  }
  return [
    "添付できない資料があります。外してから作成してください。",
    ...problems,
  ].join("\n");
};

/** 作成画面から編集画面へ渡す、画面遷移の state */
interface PendingThemeDocumentsState {
  pendingDocumentFiles: File[];
}

/**
 * 選んだ資料を引き渡す、画面遷移の state を作る
 *
 * @param files - 作成画面で選んだ資料
 */
export const toPendingThemeDocumentsState = (
  files: File[]
): PendingThemeDocumentsState => ({ pendingDocumentFiles: files });

/**
 * 画面遷移の state から、引き渡された資料を読み出す
 *
 * state は画面の外（履歴）から来る値のため、ここで形を確かめる。
 * 資料の引き渡しがないときは、空の配列を返す。
 * 形が想定と違うときは、エラーを記録して空の配列を返す。
 * 理由: 引き渡しの不具合で編集画面ごと開けなくなるより、資料を自分で追加し直せるほうがよいため。
 *
 * @param state - react-router の location.state
 */
export const readPendingThemeDocumentFiles = (state: unknown): File[] => {
  if (
    typeof state !== "object" ||
    state === null ||
    !("pendingDocumentFiles" in state)
  ) {
    return [];
  }
  const { pendingDocumentFiles } = state;
  if (
    !Array.isArray(pendingDocumentFiles) ||
    !pendingDocumentFiles.every((file) => file instanceof File)
  ) {
    console.error(
      "Ignored pending theme documents with unexpected shape:",
      pendingDocumentFiles
    );
    return [];
  }
  return pendingDocumentFiles;
};
