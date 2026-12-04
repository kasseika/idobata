/**
 * テーマ編集ページ
 *
 * テーマの内容を「設定」「AIパイプライン」「重要論点」「その他の意見」のタブに分けて表示する。
 * 参考資料はテーマの内容の一部として「設定」タブに置く。
 * 選んだタブは URL のクエリ（?tab=）に残し、再読み込みやリンクの共有で同じタブを開けるようにする。
 * チャットスレッド一覧と分析ツール（埋め込み生成・ベクトル検索・クラスタリング）へのリンクはヘッダーに置く。
 *
 * 注意: 「設定」タブの「更新」で保存されるのは、基本情報と公開設定だけである。
 *       AIパイプラインは「AIパイプライン」タブの保存ボタンで別に保存する。
 *       参考資料の追加や論点の生成などは、その場で API を呼び出す。
 *       作成画面から参考資料が引き渡された場合は、参考資料パネルに渡して添付させる（issue #236）。
 *       パネルが添付を始めたら、遷移の state を消して資料を手放す（再読み込みやパネルの作り直しで二重に添付しないため）。
 */
import React from "react";
import { useCallback, useEffect, useState } from "react";
import type { FC } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import OtherOpinionsPanel from "../components/theme/OtherOpinionsPanel";
import SharpQuestionsPanel from "../components/theme/SharpQuestionsPanel";
import ThemeDocumentsPanel from "../components/theme/ThemeDocumentsPanel";
import ThemeForm from "../components/theme/ThemeForm";
import ThemePipelinePanel from "../components/theme/ThemePipelinePanel";
import { readPendingThemeDocumentFiles } from "../components/theme/pendingThemeDocuments";
import { Button } from "../components/ui/button";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../components/ui/tabs";
import { apiClient } from "../services/api/apiClient";
import type { Theme } from "../services/api/types";

/** タブの一覧。並び順は画面に表示する順と同じ */
const THEME_EDIT_TABS = [
  { value: "settings", label: "設定" },
  { value: "pipeline", label: "AIパイプライン" },
  { value: "questions", label: "重要論点" },
  { value: "opinions", label: "その他の意見" },
] as const;

type ThemeEditTab = (typeof THEME_EDIT_TABS)[number]["value"];

/** URL にタブの指定がないとき、または知らない値のときに開くタブ */
const DEFAULT_TAB: ThemeEditTab = "settings";

/** URL のクエリの値が、このページのタブのどれかであるかを判定する */
const isThemeEditTab = (value: string | null): value is ThemeEditTab =>
  THEME_EDIT_TABS.some((tab) => tab.value === value);

const ThemeEdit: FC = () => {
  const { themeId } = useParams<{ themeId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  // 作成画面から引き渡された参考資料。最初の描画で一度だけ読み、パネルが添付を始めるまで保持する
  const [pendingDocumentFiles, setPendingDocumentFiles] = useState(() =>
    readPendingThemeDocumentFiles(location.state)
  );
  const [theme, setTheme] = useState<Theme | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const requestedTab = searchParams.get("tab");
  const activeTab = isThemeEditTab(requestedTab) ? requestedTab : DEFAULT_TAB;

  /** タブを切り替え、URL のクエリに残す。タブの切り替えごとに履歴を増やさないよう置き換える */
  const handleTabChange = (value: string) => {
    if (!isThemeEditTab(value)) return;
    setSearchParams({ tab: value }, { replace: true });
  };

  /**
   * パネルが引き渡された資料の添付を始めたときに、資料を手放す
   *
   * 遷移の state は再読み込みしても残るため、ここで消して二重に添付しないようにする。
   * 添付を始める前（テーマの読み込み中など）に再読み込みされても資料を失わないよう、ページを開いた時点では消さない。
   * パネルを作り直しても添付し直さないよう、パネルに渡す資料も空にする。
   * パスとクエリ（選んだタブ）はそのまま残し、履歴は増やさない。
   */
  const { pathname, search } = location;
  const handlePendingDocumentFilesTaken = useCallback(() => {
    setPendingDocumentFiles([]);
    navigate({ pathname, search }, { replace: true, state: null });
  }, [navigate, pathname, search]);

  useEffect(() => {
    const fetchTheme = async () => {
      if (!themeId) {
        navigate("/themes");
        return;
      }

      setLoading(true);
      const result = await apiClient.getThemeById(themeId);

      result.match(
        (data) => {
          setTheme(data);
          setError(null);
        },
        (error) => {
          console.error("Failed to fetch theme %s:", themeId, error);
          setError("テーマの取得に失敗しました。");
        }
      );

      setLoading(false);
    };

    fetchTheme();
  }, [themeId, navigate]);

  if (loading) {
    return <div className="text-center py-4">読み込み中...</div>;
  }

  if (error) {
    return (
      <div className="bg-red-100 text-red-700 p-4 rounded mb-4">{error}</div>
    );
  }

  if (!theme) {
    return <div className="text-center py-4">テーマが見つかりません。</div>;
  }

  return (
    <div>
      <div className="flex flex-col gap-4 mb-6 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-sm text-muted-foreground">テーマ編集</p>
          <h1 className="text-2xl font-bold break-words">{theme.title}</h1>
        </div>
        <nav
          aria-label="このテーマの関連ページ"
          className="flex flex-wrap gap-2"
        >
          <Button asChild variant="outline" size="sm">
            <Link to={`/themes/${theme._id}/threads`}>
              チャットスレッド一覧
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to={`/themes/${theme._id}/embeddings`}>埋め込み生成</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to={`/themes/${theme._id}/vector-search`}>ベクトル検索</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to={`/themes/${theme._id}/clustering`}>クラスタリング</Link>
          </Button>
        </nav>
      </div>

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList className="h-auto flex-wrap justify-start">
          {THEME_EDIT_TABS.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {/*
          どのタブも forceMount で常に描画し、選ばれていないタブは hidden で隠す。
          理由: 切り替えのたびに描画し直すと、設定タブで保存前に入力した内容が消えてしまうため
        */}
        <TabsContent
          value="settings"
          forceMount
          hidden={activeTab !== "settings"}
          className="mt-6"
        >
          <ThemeForm
            theme={theme}
            isEdit
            afterSections={
              // テーマの参考資料（issue #200）。ThemeForm は保存後に一覧へ戻るため、取得時のステータスが保存済みの値になる
              <ThemeDocumentsPanel
                themeId={theme._id}
                themeStatus={theme.status}
                pendingFiles={pendingDocumentFiles}
                onPendingFilesTaken={handlePendingDocumentFilesTaken}
              />
            }
          />
        </TabsContent>

        <TabsContent
          value="pipeline"
          forceMount
          hidden={activeTab !== "pipeline"}
          className="mt-6"
        >
          <ThemePipelinePanel theme={theme} />
        </TabsContent>

        <TabsContent
          value="questions"
          forceMount
          hidden={activeTab !== "questions"}
          className="mt-6"
        >
          <SharpQuestionsPanel themeId={theme._id} />
        </TabsContent>

        <TabsContent
          value="opinions"
          forceMount
          hidden={activeTab !== "opinions"}
          className="mt-6"
        >
          <OtherOpinionsPanel themeId={theme._id} />
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default ThemeEdit;
