/**
 * 参考資料セクション（issue #200）
 *
 * 目的: テーマ詳細ページで、テーマの主催者が登録した参考資料を参加者が読めるようにする。
 *       チャットの AI はこれらの資料を前提に対話するため、AI が何を前提に話しているかを
 *       参加者自身が確かめられるようにする。
 * 仕様: - 資料の一覧（資料名と要約）を表示し、資料を押すとドロワーで「ソースガイド」と「全文」を切り替えて読める
 *       - ドロワーは PC（幅 1280px 以上）では右から、それ以外では下から出す
 *       - 本文は「全文」を開いたときに取得する（一覧を軽くするため）。取得に失敗したら、開き直すと取り直す
 *       - 本文の応答は、その資料をまだ開いている場合だけ反映する（遅れた応答で別の資料の本文を表示しないため）
 *       - 資料が0件のとき、または一覧の取得に失敗したときは、何も表示しない
 *         （資料はテーマの補足であり、取得の失敗でページ全体の表示を妨げないため）
 */
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import {
  type ReferenceDocumentSummary,
  apiClient,
} from "../../services/api/apiClient";
import SectionHeading from "../common/SectionHeading";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../ui/base/sheet";

interface ReferenceDocumentsSectionProps {
  themeId: string;
}

/** ドロワーで表示している内容 */
type DrawerTab = "guide" | "fullText";

/**
 * 本文の読み込みの状態
 * - idle: まだ読み込んでいない
 * - loading: 読み込み中
 * - loaded: 読み込み済み
 * - failed: 読み込みに失敗した
 */
type FullTextState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "loaded"; text: string }
  | { kind: "failed" };

/** PC とみなす画面幅（チャットの固定パネルと同じ基準） */
const DESKTOP_MEDIA_QUERY = "(min-width: 1280px)";

const ReferenceDocumentsSection = ({
  themeId,
}: ReferenceDocumentsSectionProps) => {
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY);
  const [documents, setDocuments] = useState<ReferenceDocumentSummary[]>([]);
  const [openDocument, setOpenDocument] =
    useState<ReferenceDocumentSummary | null>(null);
  const [tab, setTab] = useState<DrawerTab>("guide");
  const [fullText, setFullText] = useState<FullTextState>({ kind: "idle" });
  // 今ドロワーで開いている資料のID。本文の応答が届いたときに、まだ同じ資料を開いているかを確かめる
  const openDocumentIdRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // テーマが変わったら、前のテーマの資料を表示しない
    setDocuments([]);
    setOpenDocument(null);
    openDocumentIdRef.current = null;
    apiClient.getReferenceDocuments(themeId).then((result) => {
      if (cancelled) return;
      if (result.isOk()) {
        setDocuments(result.value.documents);
        return;
      }
      console.error(
        "Failed to fetch reference documents for theme %s:",
        themeId,
        result.error
      );
    });
    return () => {
      cancelled = true;
    };
  }, [themeId]);

  /** 資料のドロワーを、ソースガイドを表示した状態で開く */
  const openDrawer = (document: ReferenceDocumentSummary) => {
    openDocumentIdRef.current = document._id;
    setOpenDocument(document);
    setTab("guide");
    setFullText({ kind: "idle" });
  };

  /** ドロワーを閉じる */
  const closeDrawer = () => {
    openDocumentIdRef.current = null;
    setOpenDocument(null);
  };

  /** 「全文」に切り替え、まだ読み込んでいなければ（または前回失敗していれば）本文を取得する */
  const showFullText = async () => {
    setTab("fullText");
    if (
      openDocument === null ||
      fullText.kind === "loading" ||
      fullText.kind === "loaded"
    ) {
      return;
    }
    const targetId = openDocument._id;
    setFullText({ kind: "loading" });
    const result = await apiClient.getReferenceDocument(themeId, targetId);
    // 応答を待つ間に、ドロワーを閉じたり別の資料を開いたりしていたら反映しない
    if (openDocumentIdRef.current !== targetId) return;
    if (result.isOk()) {
      setFullText({ kind: "loaded", text: result.value.text });
      return;
    }
    console.error(
      "Failed to fetch reference document %s:",
      targetId,
      result.error
    );
    setFullText({ kind: "failed" });
  };

  if (documents.length === 0) {
    return null;
  }

  /** ドロワーの「全文」の中身を描画する */
  const renderFullText = () => {
    switch (fullText.kind) {
      case "idle":
      case "loading":
        return <p className="text-sm text-zinc-500">読み込み中...</p>;
      case "failed":
        return (
          <p className="text-sm text-red-600" role="alert">
            資料の本文を読み込めませんでした。
          </p>
        );
      case "loaded":
        return (
          <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-zinc-800">
            {fullText.text}
          </pre>
        );
      default: {
        const _exhaustive: never = fullText;
        return _exhaustive;
      }
    }
  };

  /** タブのボタンの見た目（選んでいるタブを強調する） */
  const tabClassName = (target: DrawerTab) =>
    `px-3 py-2 text-sm font-medium border-b-2 ${
      tab === target
        ? "border-blue-600 text-blue-700"
        : "border-transparent text-zinc-500 hover:text-zinc-700"
    }`;

  return (
    <div className="mb-8">
      <SectionHeading title={`参考資料（${documents.length}件）`} />
      <p className="mb-3 text-sm text-zinc-600">
        このテーマの主催者が登録した資料です。AI
        はこれらの資料を前提に対話します。
      </p>
      <ul className="space-y-2">
        {documents.map((document) => (
          <li key={document._id}>
            <button
              type="button"
              onClick={() => openDrawer(document)}
              className="w-full rounded-lg border border-zinc-200 bg-white p-3 text-left hover:bg-zinc-50"
            >
              <span className="block font-medium text-zinc-800">
                {document.fileName}
              </span>
              <span className="mt-1 block truncate text-sm text-zinc-600">
                {document.sourceGuide
                  ? document.sourceGuide.summary
                  : "要約を準備しています。資料を押すと全文を読めます。"}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <Sheet
        open={openDocument !== null}
        onOpenChange={(open) => {
          if (!open) closeDrawer();
        }}
      >
        {openDocument && (
          <SheetContent
            side={isDesktop ? "right" : "bottom"}
            className={
              isDesktop
                ? "w-full overflow-y-auto sm:max-w-xl"
                : "h-[85vh] overflow-y-auto"
            }
          >
            <SheetHeader className="mb-2">
              <div className="flex items-center justify-between gap-2">
                <SheetTitle className="text-base font-semibold text-zinc-800">
                  {openDocument.fileName}
                </SheetTitle>
                <SheetClose className="rounded-sm opacity-70 hover:opacity-100">
                  <X className="h-4 w-4" />
                  <span className="sr-only">閉じる</span>
                </SheetClose>
              </div>
              <SheetDescription className="text-xs text-zinc-500">
                {openDocument.charCount.toLocaleString("ja-JP")}字
              </SheetDescription>
            </SheetHeader>

            <div className="mb-4 flex border-b border-zinc-200">
              <button
                type="button"
                aria-pressed={tab === "guide"}
                className={tabClassName("guide")}
                onClick={() => setTab("guide")}
              >
                ソースガイド
              </button>
              <button
                type="button"
                aria-pressed={tab === "fullText"}
                className={tabClassName("fullText")}
                onClick={showFullText}
              >
                全文
              </button>
            </div>

            {tab === "guide" ? (
              openDocument.sourceGuide ? (
                <div className="space-y-4">
                  <p className="text-sm leading-relaxed text-zinc-800">
                    {openDocument.sourceGuide.summary}
                  </p>
                  <div>
                    <h3 className="mb-2 text-sm font-semibold text-zinc-700">
                      主なトピック
                    </h3>
                    <ul className="flex flex-wrap gap-2">
                      {openDocument.sourceGuide.topics.map((topic, index) => (
                        <li
                          // 同じトピックが重なってもキーが衝突しないよう、位置も含める
                          key={`${index}-${topic}`}
                          className="rounded-full bg-zinc-100 px-3 py-1 text-xs text-zinc-700"
                        >
                          {topic}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <p className="text-xs text-zinc-500">
                    ソースガイドは AI
                    が資料から作成した要約です。正確な内容は「全文」で確かめてください。
                  </p>
                </div>
              ) : (
                <p className="text-sm text-zinc-500">
                  要約を準備しています。「全文」で資料を読めます。
                </p>
              )
            ) : (
              renderFullText()
            )}
          </SheetContent>
        )}
      </Sheet>
    </div>
  );
};

export default ReferenceDocumentsSection;
