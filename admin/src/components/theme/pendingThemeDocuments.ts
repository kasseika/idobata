/**
 * 作成画面から編集画面へ引き渡す参考資料（issue #236）
 *
 * 目的: 参考資料の API はテーマIDを必要とするため、新規作成画面では資料を添付できない。
 *       そこで作成画面では資料を選ぶだけにし、作成後に開く編集画面（設定タブ）へ、
 *       画面遷移の state でファイルを引き渡す。添付は編集画面の参考資料パネルが行う。
 * 内容: 引き渡しの state の作り方と読み方、添付できるファイルの形式を、このモジュールだけが知る。
 * 注意: 遷移の state はページを再読み込みしても残る。読んだ側は、二重に添付しないよう state を消すこと。
 */

/** 添付できる形式（バックエンドは拡張子で判定する） */
export const ACCEPTED_THEME_DOCUMENT_EXTENSIONS = ".pdf,.docx,.txt,.md";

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
