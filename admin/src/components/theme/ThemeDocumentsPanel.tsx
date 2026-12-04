/**
 * 参考資料パネル（issue #200）
 *
 * 目的: テーマ編集画面で、チャットAIが前提として参照する参考資料を添付・閲覧・編集・削除できるようにする。
 *       テーマ編集画面では「設定」タブのフォームの下に置く。各操作はその場で保存され、フォームの「更新」とは関係しない。
 * 仕様: テーマの保存済みステータスによって、できる操作が変わる（バックエンドの制限と同じ）。
 *       - draft: 理由なしで添付・テキストの編集・削除ができる
 *       - active: すべての変更に変更理由が必要。理由は変更履歴に残る
 *       - closed / archived: テキストとソースガイドの閲覧だけができる
 *       ソースガイド（LLM が生成する要約と主なトピック）は、資料の添付・テキストの編集の後に自動で生成される。
 *       生成には数秒かかるため、管理者は「再読み込み」で結果を確かめる。
 *       意見募集中のテーマでは、公開中のソースガイドは再生成できない（直すときは編集する）。
 *       作成画面で選ばれた資料（pendingFiles）は、パネルを開いたときに選んだ順に1つずつ添付する（issue #236）。
 *       添付できなかった資料は、ファイル名と理由を表示する。残りの資料の添付は続ける。
 *       添付中は、再読み込みやタブを閉じる前にブラウザの確認を出す（管理画面の中での移動は止めない）。
 * 注意: 抽出したテキストと生成済みのソースガイドは、参加者にも公開される。
 *       公開前に個人名などを取り除けるよう、テキストとソースガイドの編集を用意している。
 *       各操作の後は、合計文字数をバックエンドの値にそろえるため、一覧を読み直す。
 *       一覧の応答は順序が入れ替わりうるため、最後に始めた読み込みの結果だけを反映する。
 *       添付・保存・削除の処理中は入力を変えられず、ダイアログも閉じられない。
 *       処理の完了時に、送った内容と画面の内容が食い違わないようにするため。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "../../services/api/apiClient";
import type {
  ThemeDocument,
  ThemeDocumentList,
  ThemeStatus,
} from "../../services/api/types";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import ThemeDocumentSourceGuideDialog from "./ThemeDocumentSourceGuideDialog";
import { ACCEPTED_THEME_DOCUMENT_EXTENSIONS } from "./pendingThemeDocuments";

interface ThemeDocumentsPanelProps {
  themeId: string;
  /** テーマの保存済みのステータス（未保存のフォームの値ではない） */
  themeStatus: ThemeStatus;
  /**
   * 作成画面から引き渡された、まだ添付していない資料（issue #236）
   *
   * パネルを開いたときに、選んだ順に1つずつ添付する。作成画面では下書きのときだけ選べるため、理由は送らない。
   */
  pendingFiles?: readonly File[];
  /**
   * 引き渡された資料の添付を始めたときに、一度だけ呼ばれる
   *
   * 親はここで資料を手放し、再読み込みやパネルの作り直しで二重に添付しないようにする。
   */
  onPendingFilesTaken?: () => void;
}

/** 引き渡された資料を添付できなかったときの、ファイル名と理由 */
interface PendingUploadFailure {
  fileName: string;
  message: string;
}

/** 引き渡された資料がないときの値（描画のたびに新しい配列を作らないため） */
const NO_PENDING_FILES: readonly File[] = [];

/**
 * 一覧の読み込みの状態
 * - loading: 読み込み中
 * - loaded: 読み込み済み
 * - failed: 読み込みに失敗した
 */
type LoadState =
  | { kind: "loading" }
  | { kind: "loaded"; list: ThemeDocumentList }
  | { kind: "failed" };

/** テキストの表示・編集ダイアログの状態（null は閉じている） */
interface EditState {
  document: ThemeDocument;
  text: string;
  reason: string;
  saving: boolean;
  error: string | null;
}

/** 削除の確認ダイアログの状態（null は閉じている） */
interface DeleteState {
  document: ThemeDocument;
  reason: string;
  deleting: boolean;
  error: string | null;
}

/** 生成済みでないソースガイドの状態ごとの表示 */
const SOURCE_GUIDE_STATUS_MESSAGES = {
  generating: "ソースガイドを生成しています。",
  failed: "ソースガイドの生成に失敗しました。",
  none: "ソースガイドはまだありません。",
} as const;

/** 数値を日本語の桁区切りで表す */
const formatNumber = (value: number) => value.toLocaleString("ja-JP");

/** 絵文字などを2文字と数えないよう、バックエンドと同じくコードポイント単位で文字数を数える */
const countChars = (text: string) => Array.from(text).length;

const ThemeDocumentsPanel = ({
  themeId,
  themeStatus,
  pendingFiles = NO_PENDING_FILES,
  onPendingFilesTaken,
}: ThemeDocumentsPanelProps) => {
  const isReadOnly = themeStatus === "closed" || themeStatus === "archived";
  const requiresReason = themeStatus === "active";

  const [loadState, setLoadState] = useState<LoadState>({ kind: "loading" });
  // 最後に始めた一覧の読み込みの番号。古い読み込みの応答で新しい一覧を上書きしないために使う
  const latestLoadId = useRef(0);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  // ファイル入力は値を直接空にできないため、key を変えて作り直す
  const [fileInputKey, setFileInputKey] = useState(0);
  const [uploadReason, setUploadReason] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [editState, setEditState] = useState<EditState | null>(null);
  const [deleteState, setDeleteState] = useState<DeleteState | null>(null);
  // ソースガイドを編集している資料（null は閉じている）
  const [guideTarget, setGuideTarget] = useState<ThemeDocument | null>(null);
  // 再生成の起動に失敗したときの理由
  const [regenerateError, setRegenerateError] = useState<string | null>(null);
  // 再生成を起動している資料のID（二重に送らないため、処理中はボタンを押せなくする）
  const [regeneratingIds, setRegeneratingIds] = useState<ReadonlySet<string>>(
    new Set()
  );

  /**
   * ソースガイドを再生成できるか
   *
   * 生成中は不可。意見募集中のテーマでは、公開中のソースガイドがない場合だけ可（バックエンドの制限と同じ）
   */
  const canRegenerate = (document: ThemeDocument) =>
    !isReadOnly &&
    document.sourceGuideStatus !== "generating" &&
    (!requiresReason || document.sourceGuide === null);

  /** 意見募集中のテーマでは理由を送り、下書きのテーマでは送らない */
  const reasonToSend = (reason: string) =>
    requiresReason ? reason.trim() : undefined;

  /** 意見募集中のテーマで、理由が入力されていない */
  const lacksReason = (reason: string) =>
    requiresReason && reason.trim() === "";

  /** 資料の一覧を読み込む */
  const load = useCallback(async () => {
    latestLoadId.current += 1;
    const loadId = latestLoadId.current;
    const result = await apiClient.getThemeDocuments(themeId);
    if (loadId !== latestLoadId.current) return;
    result.match(
      (list) => setLoadState({ kind: "loaded", list }),
      (error) => {
        console.error(
          "Failed to fetch theme documents for theme %s:",
          themeId,
          error
        );
        setLoadState({ kind: "failed" });
      }
    );
  }, [themeId]);

  useEffect(() => {
    load();
  }, [load]);

  // 引き渡された資料の添付で、何個目を添付しているか（null は添付していない）
  const [pendingProgress, setPendingProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [pendingFailures, setPendingFailures] = useState<
    PendingUploadFailure[]
  >([]);
  // 引き渡された資料の添付を始めたか。開発時の StrictMode で効果が2回走っても、二重に添付しないために使う
  const hasStartedPendingUploads = useRef(false);

  useEffect(() => {
    if (hasStartedPendingUploads.current || pendingFiles.length === 0) return;
    hasStartedPendingUploads.current = true;
    onPendingFilesTaken?.();

    /** 引き渡された資料を、選んだ順に1つずつ添付し、最後に一覧を読み直す */
    const uploadPendingFiles = async () => {
      setIsUploading(true);
      const failures: PendingUploadFailure[] = [];
      for (const [index, file] of pendingFiles.entries()) {
        setPendingProgress({ current: index + 1, total: pendingFiles.length });
        const result = await apiClient.uploadThemeDocument(
          themeId,
          file,
          undefined
        );
        if (result.isErr()) {
          console.error(
            "Failed to upload pending theme document %s for theme %s:",
            file.name,
            themeId,
            result.error
          );
          failures.push({ fileName: file.name, message: result.error.message });
        }
      }
      setPendingFailures(failures);
      setPendingProgress(null);
      setIsUploading(false);
      await load();
    };
    uploadPendingFiles();
  }, [pendingFiles, themeId, load, onPendingFilesTaken]);

  // 引き渡された資料の添付中は、再読み込みやタブを閉じる前にブラウザの確認を出す。
  // 途中で離れると、残りの資料が添付されず、添付できなかった資料も伝えられないため。
  // 管理画面の中での移動（リンクや「更新」）は止めない（react-router の useBlocker はデータルーターが必要なため）
  const isUploadingPendingFiles = pendingProgress !== null;
  useEffect(() => {
    if (!isUploadingPendingFiles) return;
    const confirmLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", confirmLeaving);
    return () => window.removeEventListener("beforeunload", confirmLeaving);
  }, [isUploadingPendingFiles]);

  /** 選んだファイルを添付する */
  const handleUpload = async () => {
    if (selectedFile === null) return;
    setIsUploading(true);
    setUploadError(null);

    const result = await apiClient.uploadThemeDocument(
      themeId,
      selectedFile,
      reasonToSend(uploadReason)
    );
    if (result.isOk()) {
      setSelectedFile(null);
      setFileInputKey((key) => key + 1);
      setUploadReason("");
      await load();
    } else {
      console.error(
        "Failed to upload theme document for theme %s:",
        themeId,
        result.error
      );
      setUploadError(result.error.message);
    }
    setIsUploading(false);
  };

  /** 編集したテキストを保存する */
  const handleSave = async () => {
    if (editState === null) return;
    setEditState({ ...editState, saving: true, error: null });

    const reason = reasonToSend(editState.reason);
    const result = await apiClient.updateThemeDocument(
      themeId,
      editState.document._id,
      reason === undefined
        ? { text: editState.text }
        : { text: editState.text, reason }
    );
    if (result.isOk()) {
      setEditState(null);
      await load();
    } else {
      console.error(
        "Failed to update theme document %s:",
        editState.document._id,
        result.error
      );
      setEditState({
        ...editState,
        saving: false,
        error: result.error.message,
      });
    }
  };

  /** 確認した資料を削除する */
  const handleDelete = async () => {
    if (deleteState === null) return;
    setDeleteState({ ...deleteState, deleting: true, error: null });

    const result = await apiClient.deleteThemeDocument(
      themeId,
      deleteState.document._id,
      reasonToSend(deleteState.reason)
    );
    if (result.isOk()) {
      setDeleteState(null);
      await load();
    } else {
      console.error(
        "Failed to delete theme document %s:",
        deleteState.document._id,
        result.error
      );
      setDeleteState({
        ...deleteState,
        deleting: false,
        error: result.error.message,
      });
    }
  };

  /** ソースガイドの再生成を起動し、生成中になった一覧を読み直す */
  const handleRegenerate = async (document: ThemeDocument) => {
    setRegenerateError(null);
    setRegeneratingIds((ids) => new Set(ids).add(document._id));
    const result = await apiClient.regenerateThemeDocumentSourceGuide(
      themeId,
      document._id
    );
    setRegeneratingIds((ids) => {
      const next = new Set(ids);
      next.delete(document._id);
      return next;
    });
    if (result.isErr()) {
      console.error(
        "Failed to regenerate source guide of theme document %s:",
        document._id,
        result.error
      );
      setRegenerateError(result.error.message);
      return;
    }
    await load();
  };

  /** 資料のソースガイド（生成済みなら要約とトピック、それ以外は状態）を描画する */
  const renderSourceGuide = (document: ThemeDocument) => {
    if (document.sourceGuideStatus === "ready" && document.sourceGuide) {
      return (
        <div className="mt-2 text-sm">
          <p>{document.sourceGuide.summary}</p>
          <ul className="mt-1 flex flex-wrap gap-1" aria-label="主なトピック">
            {document.sourceGuide.topics.map((topic, index) => (
              <li
                // 同じトピックが重なってもキーが衝突しないよう、位置も含める
                key={`${index}-${topic}`}
                className="rounded bg-secondary px-2 py-0.5 text-xs text-secondary-foreground"
              >
                {topic}
              </li>
            ))}
          </ul>
        </div>
      );
    }
    const status =
      document.sourceGuideStatus === "ready"
        ? "none"
        : document.sourceGuideStatus;
    return (
      <p className="mt-2 text-sm text-muted-foreground">
        {SOURCE_GUIDE_STATUS_MESSAGES[status]}
      </p>
    );
  };

  /** 読み込んだ一覧を描画する */
  const renderList = () => {
    switch (loadState.kind) {
      case "loading":
        return <p className="text-muted-foreground">読み込み中...</p>;
      case "failed":
        return (
          <p className="text-destructive" role="alert">
            参考資料の読み込みに失敗しました。
          </p>
        );
      case "loaded": {
        const { documents, totalChars, maxTotalChars } = loadState.list;
        return (
          <div>
            <p className="text-sm text-muted-foreground mb-2">
              合計 {formatNumber(totalChars)} / {formatNumber(maxTotalChars)} 字
            </p>
            {documents.length === 0 ? (
              <p className="text-muted-foreground">
                参考資料はまだ登録されていません。
              </p>
            ) : (
              <ul className="divide-y border rounded">
                {documents.map((document) => (
                  <li
                    key={document._id}
                    className="flex items-start justify-between gap-4 p-3"
                  >
                    <div className="min-w-0">
                      <p className="font-medium truncate">
                        {document.fileName}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        <span>{formatNumber(document.charCount)}字</span>
                        <span className="ml-3">
                          更新:{" "}
                          {new Date(document.updatedAt).toLocaleString("ja-JP")}
                        </span>
                      </p>
                      {renderSourceGuide(document)}
                    </div>
                    <div className="flex flex-wrap justify-end gap-2 shrink-0 max-w-xs">
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`${document.fileName} のテキストを${isReadOnly ? "表示" : "編集"}`}
                        onClick={() =>
                          setEditState({
                            document,
                            text: document.text,
                            reason: "",
                            saving: false,
                            error: null,
                          })
                        }
                      >
                        {isReadOnly ? "テキストを表示" : "テキストを編集"}
                      </Button>
                      {!isReadOnly && (
                        <Button
                          type="button"
                          variant="outline"
                          aria-label={`${document.fileName} のソースガイドを編集`}
                          disabled={document.sourceGuideStatus === "generating"}
                          onClick={() => setGuideTarget(document)}
                        >
                          ソースガイドを編集
                        </Button>
                      )}
                      {canRegenerate(document) && (
                        <Button
                          type="button"
                          variant="outline"
                          aria-label={`${document.fileName} のソースガイドを再生成`}
                          disabled={regeneratingIds.has(document._id)}
                          onClick={() => handleRegenerate(document)}
                        >
                          再生成
                        </Button>
                      )}
                      {!isReadOnly && (
                        <Button
                          type="button"
                          variant="destructive"
                          aria-label={`${document.fileName} を削除`}
                          onClick={() =>
                            setDeleteState({
                              document,
                              reason: "",
                              deleting: false,
                              error: null,
                            })
                          }
                        >
                          削除
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      }
      default: {
        const _exhaustive: never = loadState;
        return _exhaustive;
      }
    }
  };

  return (
    <section className="rounded-lg border border-border p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">参考資料</h2>
          {/* テーマのフォームと同じタブに置くため、「更新」とは別に保存されることを示す */}
          <span className="text-sm bg-muted text-muted-foreground px-2 py-0.5 rounded-full">
            変更はすぐ反映されます
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={load}
          disabled={loadState.kind === "loading"}
        >
          再読み込み
        </Button>
      </div>
      <p className="text-sm text-muted-foreground mb-2">
        登録した資料のテキストは、チャットAIが対話の前提として参照します。PDF・Word（docx）・テキスト・Markdown
        に対応し、1ファイル5MBまで、テーマ全体で10万字まで登録できます。
      </p>
      <p className="text-sm text-amber-700 mb-4">
        資料のテキストとソースガイドは、参加者にも公開されます（下書きのテーマは参加者に見えません）。個人名など公開できない内容は「テキストを編集」「ソースガイドを編集」で取り除いてください。
      </p>

      {isReadOnly ? (
        <p className="text-sm text-muted-foreground mb-4">
          意見募集を終えたテーマの参考資料は変更できません。
        </p>
      ) : (
        <div className="mb-4 space-y-2">
          <div>
            <label
              htmlFor="themeDocumentFile"
              className="block text-sm font-medium mb-1"
            >
              追加する資料
            </label>
            <input
              key={fileInputKey}
              id="themeDocumentFile"
              disabled={isUploading}
              type="file"
              accept={ACCEPTED_THEME_DOCUMENT_EXTENSIONS}
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              className="text-sm"
            />
          </div>
          {requiresReason && (
            <div>
              <label
                htmlFor="themeDocumentUploadReason"
                className="block text-sm font-medium mb-1"
              >
                追加の理由
                <span className="text-destructive ml-1" aria-hidden="true">
                  *
                </span>
              </label>
              <input
                id="themeDocumentUploadReason"
                disabled={isUploading}
                required
                type="text"
                value={uploadReason}
                onChange={(e) => setUploadReason(e.target.value)}
                placeholder="例: 手当の経緯を前提として共有するため"
                className="w-full h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
              <p className="text-xs text-muted-foreground mt-1">
                意見募集中のテーマでは、理由と変更内容が変更履歴に残ります。
              </p>
            </div>
          )}
          <Button
            type="button"
            onClick={handleUpload}
            disabled={
              selectedFile === null || isUploading || lacksReason(uploadReason)
            }
          >
            {isUploading ? "追加しています..." : "資料を追加"}
          </Button>
          {uploadError && (
            <p className="text-destructive text-sm" role="alert">
              {uploadError}
            </p>
          )}
          {pendingProgress && (
            <div className="text-sm">
              <output className="block text-muted-foreground">
                作成時に選んだ資料を添付しています（{pendingProgress.current}/
                {pendingProgress.total}）
              </output>
              {/* 途中で離れると、添付できなかった資料を伝えられないため */}
              <p className="text-amber-700">
                添付が終わるまで、この画面を離れたり再読み込みしたりしないでください。
              </p>
            </div>
          )}
          {pendingFailures.length > 0 && (
            <div className="text-destructive text-sm" role="alert">
              <p>作成時に選んだ資料のうち、次の資料は添付できませんでした。</p>
              <ul className="list-disc pl-6">
                {pendingFailures.map((failure, index) => (
                  // 同じ名前のファイルが重なってもキーが衝突しないよう、位置も含める
                  <li key={`${index}-${failure.fileName}`}>
                    {failure.fileName}: {failure.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {regenerateError && (
        <p className="text-destructive text-sm mb-2" role="alert">
          {regenerateError}
        </p>
      )}

      {renderList()}

      {guideTarget && (
        <ThemeDocumentSourceGuideDialog
          themeId={themeId}
          document={guideTarget}
          requiresReason={requiresReason}
          onClose={() => setGuideTarget(null)}
          onSaved={load}
        />
      )}

      {/* テキストの表示・編集ダイアログ */}
      <Dialog
        open={editState !== null}
        onOpenChange={(open) => {
          // 保存の処理中は閉じない（完了時に、閉じた後の別の資料の編集を上書きしないため）
          if (!open && !editState?.saving) setEditState(null);
        }}
      >
        {editState && (
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle>{editState.document.fileName}</DialogTitle>
              <DialogDescription>
                {isReadOnly
                  ? "チャットAIが参照している資料のテキストです。"
                  : "チャットAIが参照するテキストを編集できます。公開できない内容や文字化けを直してください。"}
              </DialogDescription>
            </DialogHeader>
            <div>
              <label
                htmlFor="themeDocumentText"
                className="block text-sm font-medium mb-1"
              >
                資料のテキスト
              </label>
              <textarea
                id="themeDocumentText"
                value={editState.text}
                readOnly={isReadOnly || editState.saving}
                onChange={(e) =>
                  setEditState({ ...editState, text: e.target.value })
                }
                rows={16}
                className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm font-mono"
              />
              <p className="text-xs text-muted-foreground mt-1">
                {formatNumber(countChars(editState.text))}字
              </p>
            </div>
            {!isReadOnly && requiresReason && (
              <div>
                <label
                  htmlFor="themeDocumentEditReason"
                  className="block text-sm font-medium mb-1"
                >
                  変更理由
                  <span className="text-destructive ml-1" aria-hidden="true">
                    *
                  </span>
                </label>
                <input
                  id="themeDocumentEditReason"
                  disabled={editState.saving}
                  required
                  type="text"
                  value={editState.reason}
                  onChange={(e) =>
                    setEditState({ ...editState, reason: e.target.value })
                  }
                  placeholder="例: 担当者名を公開しないため"
                  className="w-full h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            )}
            {editState.error && (
              <p className="text-destructive text-sm" role="alert">
                {editState.error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setEditState(null)}
                disabled={editState.saving}
              >
                {isReadOnly ? "閉じる" : "キャンセル"}
              </Button>
              {!isReadOnly && (
                <Button
                  type="button"
                  onClick={handleSave}
                  disabled={
                    editState.saving ||
                    editState.text.trim() === "" ||
                    editState.text === editState.document.text ||
                    lacksReason(editState.reason)
                  }
                >
                  {editState.saving ? "保存しています..." : "保存"}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      {/* 削除の確認ダイアログ */}
      <Dialog
        open={deleteState !== null}
        onOpenChange={(open) => {
          // 削除の処理中は閉じない（完了時に、閉じた後の別の資料の確認を上書きしないため）
          if (!open && !deleteState?.deleting) setDeleteState(null);
        }}
      >
        {deleteState && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>資料を削除</DialogTitle>
              <DialogDescription>
                「{deleteState.document.fileName}
                」を削除します。チャットAIはこの資料を参照しなくなります。
              </DialogDescription>
            </DialogHeader>
            {requiresReason && (
              <div>
                <label
                  htmlFor="themeDocumentDeleteReason"
                  className="block text-sm font-medium mb-1"
                >
                  変更理由
                  <span className="text-destructive ml-1" aria-hidden="true">
                    *
                  </span>
                </label>
                <input
                  id="themeDocumentDeleteReason"
                  disabled={deleteState.deleting}
                  required
                  type="text"
                  value={deleteState.reason}
                  onChange={(e) =>
                    setDeleteState({ ...deleteState, reason: e.target.value })
                  }
                  placeholder="例: 古い規程を参照させないため"
                  className="w-full h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            )}
            {deleteState.error && (
              <p className="text-destructive text-sm" role="alert">
                {deleteState.error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDeleteState(null)}
                disabled={deleteState.deleting}
              >
                キャンセル
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={handleDelete}
                disabled={
                  deleteState.deleting || lacksReason(deleteState.reason)
                }
              >
                {deleteState.deleting ? "削除しています..." : "削除する"}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
};

export default ThemeDocumentsPanel;
