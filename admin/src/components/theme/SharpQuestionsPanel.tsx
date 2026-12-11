/**
 * テーマの重要論点パネル
 *
 * テーマ編集ページの「重要論点」タブに表示する。重要論点の生成と一覧表示、
 * 論点ごとのイラストまとめ・論点まとめ・市民意見レポートの生成を行う。
 * 一覧には論点ごとの「気になる」の数（issue #178）も表示する。
 * 論点は、確認ダイアログを経て削除できる（issue #272）。意見募集中のテーマでは、
 * 参加者がその論点で会話できなくなることをダイアログで警告する。
 *
 * 注意: ここでの操作は API をすぐに呼び出す。テーマ設定のフォームの保存とは関係しない。
 */
import React, { useEffect, useRef, useState } from "react";
import type { FC } from "react";
import { apiClient } from "../../services/api/apiClient";
import type { Question, ThemeStatus } from "../../services/api/types";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";

/** 重要論点の生成を始めてから、一覧を読み直すまでの待ち時間（ミリ秒） */
const QUESTIONS_REFRESH_DELAY_MS = 5000;

interface SharpQuestionsPanelProps {
  /** 重要論点を扱うテーマの ID */
  themeId: string;
  /** テーマの保存済みのステータス。削除の確認で、参加者への影響を警告するかどうかに使う */
  themeStatus: ThemeStatus;
}

/** 論点の削除の確認ダイアログの状態（null は閉じている） */
interface DeleteState {
  question: Question;
  deleting: boolean;
  error: string | null;
}

const SharpQuestionsPanel: FC<SharpQuestionsPanelProps> = ({
  themeId,
  themeStatus,
}) => {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(
    null
  );
  const [isLoadingQuestions, setIsLoadingQuestions] = useState(false);
  const [isGeneratingQuestions, setIsGeneratingQuestions] = useState(false);
  const [isGeneratingReports, setIsGeneratingReports] = useState<
    Record<string, boolean>
  >({});
  const [isGeneratingDebateAnalysis, setIsGeneratingDebateAnalysis] = useState<
    Record<string, boolean>
  >({});
  const [isGeneratingVisualReport, setIsGeneratingVisualReport] = useState<
    Record<string, boolean>
  >({});
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [questionsError, setQuestionsError] = useState<string | null>(null);
  const [deleteState, setDeleteState] = useState<DeleteState | null>(null);
  // 重要論点ごとの「気になる」の数（issue #178）。未取得・取得失敗のときは null
  const [likeCounts, setLikeCounts] = useState<Record<string, number> | null>(
    null
  );
  const [likeCountsError, setLikeCountsError] = useState<string | null>(null);
  // 最新の読み込み（論点一覧と「気になる」の数）の番号。古い読み込みの応答で、新しい結果を上書きしないために使う
  const latestLoadRequestRef = useRef(0);
  // 表示中のテーマ。生成の応答が届いた時点で、別のテーマに切り替わっていないかを確かめるために使う
  const currentThemeIdRef = useRef(themeId);
  // 生成後の再読み込みのタイマー。テーマを切り替えたら取り消す
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    currentThemeIdRef.current = themeId;
    // 前のテーマの論点を、切り替え後のテーマで削除できる状態を残さない
    setDeleteState(null);
    fetchQuestions(themeId);
    return () => {
      // 前のテーマの再読み込みが、切り替え後に走らないようにする
      if (refreshTimerRef.current !== null) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, [themeId]);

  const fetchQuestions = async (themeId: string) => {
    setIsLoadingQuestions(true);
    setQuestionsError(null);
    // 論点一覧の読み込みを始めた時点で、それより前の読み込み（論点一覧・「気になる」の数）を無効にする
    const requestId = ++latestLoadRequestRef.current;

    const result = await apiClient.getQuestionsByTheme(themeId);
    if (requestId !== latestLoadRequestRef.current) {
      return;
    }

    if (result.isErr()) {
      console.error("Failed to fetch questions:", result.error);
      setQuestionsError("重要論点の読み込みに失敗しました。");
      setIsLoadingQuestions(false);
      return;
    }

    setQuestions(result.value);
    setIsLoadingQuestions(false);
    await fetchLikeCounts(themeId, requestId);
  };

  /**
   * 重要論点ごとの「気になる」の数を読み込む（issue #178）
   *
   * 注意: 失敗したときは数を表示しない（0 と誤解させないため）。論点一覧の表示は妨げない。
   *       テーマの切り替えや生成後の再読み込みで読み込みが重なった場合は、
   *       最新の読み込み（requestId が最新のもの）の応答だけを反映する。
   */
  const fetchLikeCounts = async (themeId: string, requestId: number) => {
    const result = await apiClient.getQuestionLikeCounts(themeId);
    if (requestId !== latestLoadRequestRef.current) {
      return;
    }
    setLikeCountsError(null);
    if (result.isErr()) {
      console.error("Failed to fetch question like counts:", result.error);
      setLikeCounts(null);
      setLikeCountsError("「気になる」の数の読み込みに失敗しました。");
      return;
    }
    setLikeCounts(result.value);
  };

  const handleGenerateQuestions = async () => {
    setIsGeneratingQuestions(true);
    setQuestionsError(null);
    setSuccessMessage(null);

    const result = await apiClient.generateQuestions(themeId);
    // 応答を待つ間に別のテーマへ切り替わった場合は、切り替え後の画面に結果を出さない
    if (currentThemeIdRef.current !== themeId) {
      return;
    }

    if (result.isErr()) {
      console.error("Failed to generate questions:", result.error);
      setQuestionsError("重要論点の生成に失敗しました。");
      setIsGeneratingQuestions(false);
      return;
    }

    setSuccessMessage(
      "重要論点の生成を開始しました。しばらくすると重要論点リストに表示されます。"
    );

    if (refreshTimerRef.current !== null) {
      clearTimeout(refreshTimerRef.current);
    }
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      fetchQuestions(themeId);
    }, QUESTIONS_REFRESH_DELAY_MS);

    setIsGeneratingQuestions(false);
  };

  /**
   * 指定した論点のイラストまとめ（ビジュアルレポート）の生成を始める
   *
   * 注意: 論点の ID は引数で受け取る。選択中の行（selectedQuestionId）から読むと、
   *       同じクリックで選択を書き換えても古い値を読んでしまうため（issue #227）
   */
  const handleGenerateVisualReport = async (questionId: string) => {
    setIsGeneratingVisualReport((prev) => ({ ...prev, [questionId]: true }));
    setQuestionsError(null);
    setSuccessMessage(null);

    const result = await apiClient.generateVisualReport(themeId, questionId);

    if (result.isErr()) {
      console.error("Failed to generate visual report:", result.error);
      setQuestionsError("ビジュアルレポートの生成に失敗しました。");
      setIsGeneratingVisualReport((prev) => ({ ...prev, [questionId]: false }));
      return;
    }

    setSuccessMessage(
      "ビジュアルレポートの生成を開始しました。しばらくすると重要論点の詳細画面で確認できます。"
    );

    setIsGeneratingVisualReport((prev) => ({ ...prev, [questionId]: false }));
  };

  const handleGenerateReport = async (
    questionId: string,
    e?: React.MouseEvent
  ) => {
    if (e) {
      e.stopPropagation();
    }

    setIsGeneratingReports((prev) => ({ ...prev, [questionId]: true }));
    setQuestionsError(null);
    setSuccessMessage(null);

    const result = await apiClient.generateReportExample(themeId, questionId);

    if (result.isErr()) {
      console.error("Failed to generate report:", result.error);
      setQuestionsError("市民意見レポート例の生成に失敗しました。");
      setIsGeneratingReports((prev) => ({ ...prev, [questionId]: false }));
      return;
    }

    setSuccessMessage(
      "市民意見レポート例の生成を開始しました。生成には数分かかる場合があります。"
    );
    setIsGeneratingReports((prev) => ({ ...prev, [questionId]: false }));
  };

  const handleGenerateDebateAnalysis = async (
    questionId: string,
    e?: React.MouseEvent
  ) => {
    if (e) {
      e.stopPropagation();
    }

    setIsGeneratingDebateAnalysis((prev) => ({ ...prev, [questionId]: true }));
    setQuestionsError(null);
    setSuccessMessage(null);

    const result = await apiClient.generateDebateAnalysis(themeId, questionId);

    if (result.isErr()) {
      console.error("Failed to generate debate analysis:", result.error);
      setQuestionsError("議論分析の生成に失敗しました。");
      setIsGeneratingDebateAnalysis((prev) => ({
        ...prev,
        [questionId]: false,
      }));
      return;
    }

    setSuccessMessage(
      "議論分析の生成を開始しました。生成には数分かかる場合があります。"
    );
    setIsGeneratingDebateAnalysis((prev) => ({
      ...prev,
      [questionId]: false,
    }));
  };

  /**
   * 確認ダイアログで確認した論点を削除し、一覧を読み直す（issue #272）
   *
   * 注意: 失敗したときはダイアログを開いたままエラーを表示し、再実行できるようにする。
   *       テーマを切り替えるとダイアログは閉じ、前のテーマの削除の応答は無視する。
   */
  const handleDeleteQuestion = async () => {
    if (deleteState === null) return;
    setDeleteState({ ...deleteState, deleting: true, error: null });

    const result = await apiClient.deleteQuestion(
      themeId,
      deleteState.question._id
    );
    // 応答を待つ間に別のテーマへ切り替わった場合は、切り替え後の画面に結果を出さず、前のテーマも読み直さない
    if (currentThemeIdRef.current !== themeId) {
      return;
    }
    if (result.isErr()) {
      console.error(
        "Failed to delete question %s:",
        deleteState.question._id,
        result.error
      );
      setDeleteState({
        ...deleteState,
        deleting: false,
        error: "重要論点の削除に失敗しました。",
      });
      return;
    }

    setDeleteState(null);
    if (selectedQuestionId === deleteState.question._id) {
      setSelectedQuestionId(null);
    }
    await fetchQuestions(themeId);
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleString("ja-JP", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const handleToggleVisibility = () => {
    alert("未実装です。");
  };

  return (
    <div>
      <h2 className="text-xl font-bold mb-4">重要論点</h2>

      {questionsError && (
        <div className="mb-4 p-4 bg-destructive/20 border border-destructive/30 rounded-lg text-destructive-foreground text-sm">
          <p className="flex items-center">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className="h-5 w-5 mr-2"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-label="エラーアイコン"
              role="img"
            >
              <title>エラーアイコン</title>
              <path
                fillRule="evenodd"
                d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                clipRule="evenodd"
              />
            </svg>
            {questionsError}
          </p>
        </div>
      )}

      {successMessage && (
        <div className="mb-4 p-4 bg-success/80 border border-success/90 rounded-lg text-success-foreground text-sm">
          <p className="flex items-center">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className="h-5 w-5 mr-2"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-label="成功アイコン"
              role="img"
            >
              <title>成功アイコン</title>
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                clipRule="evenodd"
              />
            </svg>
            {successMessage}
          </p>
        </div>
      )}

      {/* Generation Button */}
      <div className="mb-6 p-4 bg-background rounded-lg border border-border shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold text-primary-dark mb-1">
              重要論点生成
            </h3>
            <p className="text-sm text-muted-foreground">
              課題データから新しい重要論点を生成します
            </p>
          </div>
          <button
            onClick={handleGenerateQuestions}
            disabled={isGeneratingQuestions}
            className="btn bg-primary text-primary-foreground px-4 py-2 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 text-sm whitespace-nowrap hover:bg-primary/90"
            type="button"
          >
            {isGeneratingQuestions ? (
              <span className="flex items-center">
                <svg
                  className="animate-spin -ml-1 mr-2 h-4 w-4 text-white"
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  aria-label="読み込み中"
                  role="img"
                >
                  <title>読み込み中</title>
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  />
                </svg>
                生成中...
              </span>
            ) : questions.length === 0 ? (
              "生成する"
            ) : (
              "さらに生成する"
            )}
          </button>
        </div>
      </div>

      {/* Questions List */}
      <div className="bg-background p-4 rounded-lg border border-border shadow-sm">
        <h3 className="text-lg font-semibold mb-4 text-primary-dark">
          重要論点一覧 ({questions.length})
        </h3>
        {likeCountsError && (
          <p className="mb-4 text-sm text-destructive" role="alert">
            {likeCountsError}
          </p>
        )}
        {isLoadingQuestions ? (
          <div className="flex items-center justify-center p-8">
            <div className="animate-pulse-slow flex space-x-2">
              <div className="w-2 h-2 bg-primary rounded-full" />
              <div className="w-2 h-2 bg-primary rounded-full" />
              <div className="w-2 h-2 bg-primary rounded-full" />
            </div>
          </div>
        ) : questions.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-border">
              <thead className="bg-muted">
                <tr>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider"
                  >
                    見出し
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider"
                  >
                    重要論点
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider"
                  >
                    気になる
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider"
                  >
                    関連するproblem
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider"
                  >
                    作成日時
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider"
                  >
                    表示
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider"
                  >
                    イラストまとめ
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider"
                  >
                    論点まとめ
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider"
                  >
                    市民意見レポート
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-sm font-medium text-muted-foreground uppercase tracking-wider"
                  >
                    削除
                  </th>
                </tr>
              </thead>
              <tbody className="bg-background divide-y divide-border">
                {questions.map((question) => (
                  <tr
                    key={question._id}
                    className={`hover:bg-muted/50 cursor-pointer ${selectedQuestionId === question._id ? "bg-muted/30" : ""}`}
                    onClick={() => setSelectedQuestionId(question._id)}
                    onKeyDown={(e) => {
                      // 行の中のボタンで押したキーは、ボタンの操作として通す（ここで止めない）
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedQuestionId(question._id);
                      }
                    }}
                    tabIndex={0}
                    aria-selected={selectedQuestionId === question._id}
                  >
                    <td className="px-6 py-4 whitespace-normal text-sm text-foreground font-medium">
                      {question.tagLine}
                    </td>
                    <td className="px-6 py-4 whitespace-normal text-sm text-foreground">
                      {question.questionText}
                      {question.tags && question.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {question.tags.map((tag) => (
                            <span
                              key={tag}
                              className="border bg-primary-100 text-primary-800 rounded-full px-2 py-0.5 text-sm"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground">
                      {likeCounts?.[question._id]}
                    </td>
                    <td className="px-6 py-4 whitespace-normal text-sm text-muted-foreground">
                      {/* We would fetch related problems here in a real implementation */}
                      <span className="text-muted-foreground italic">
                        関連データは取得中...
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-muted-foreground">
                      {formatDate(question.createdAt)}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleVisibility();
                        }}
                        className="px-3 py-1 bg-success/20 text-success-foreground rounded-full text-sm font-medium"
                        type="button"
                      >
                        表示
                      </button>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedQuestionId(question._id);
                          handleGenerateVisualReport(question._id);
                        }}
                        disabled={isGeneratingVisualReport[question._id]}
                        aria-label={`「${question.tagLine}」のイラストまとめを更新する`}
                        className="px-3 py-1 bg-primary text-primary-foreground rounded-full text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary/90"
                        type="button"
                      >
                        {isGeneratingVisualReport[question._id] ? (
                          <span className="flex items-center">
                            <svg
                              className="animate-spin -ml-1 mr-1 h-3 w-3"
                              xmlns="http://www.w3.org/2000/svg"
                              fill="none"
                              viewBox="0 0 24 24"
                              aria-label="読み込み中"
                              role="img"
                            >
                              <title>読み込み中</title>
                              <circle
                                className="opacity-25"
                                cx="12"
                                cy="12"
                                r="10"
                                stroke="currentColor"
                                strokeWidth="4"
                              />
                              <path
                                className="opacity-75"
                                fill="currentColor"
                                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                              />
                            </svg>
                            生成中
                          </span>
                        ) : (
                          "更新する"
                        )}
                      </button>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleGenerateDebateAnalysis(question._id, e);
                        }}
                        disabled={isGeneratingDebateAnalysis[question._id]}
                        aria-label={`「${question.tagLine}」の論点まとめを更新する`}
                        className="px-3 py-1 bg-primary text-primary-foreground rounded-full text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary/90"
                        type="button"
                      >
                        {isGeneratingDebateAnalysis[question._id] ? (
                          <span className="flex items-center">
                            <svg
                              className="animate-spin -ml-1 mr-1 h-3 w-3"
                              xmlns="http://www.w3.org/2000/svg"
                              fill="none"
                              viewBox="0 0 24 24"
                              aria-label="読み込み中"
                              role="img"
                            >
                              <title>読み込み中</title>
                              <circle
                                className="opacity-25"
                                cx="12"
                                cy="12"
                                r="10"
                                stroke="currentColor"
                                strokeWidth="4"
                              />
                              <path
                                className="opacity-75"
                                fill="currentColor"
                                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                              />
                            </svg>
                            生成中
                          </span>
                        ) : (
                          "更新する"
                        )}
                      </button>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleGenerateReport(question._id, e);
                        }}
                        disabled={isGeneratingReports[question._id]}
                        aria-label={`「${question.tagLine}」の市民意見レポートを更新する`}
                        className="px-3 py-1 bg-primary text-primary-foreground rounded-full text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary/90"
                        type="button"
                      >
                        {isGeneratingReports[question._id] ? (
                          <span className="flex items-center">
                            <svg
                              className="animate-spin -ml-1 mr-1 h-3 w-3"
                              xmlns="http://www.w3.org/2000/svg"
                              fill="none"
                              viewBox="0 0 24 24"
                              aria-label="読み込み中"
                              role="img"
                            >
                              <title>読み込み中</title>
                              <circle
                                className="opacity-25"
                                cx="12"
                                cy="12"
                                r="10"
                                stroke="currentColor"
                                strokeWidth="4"
                              />
                              <path
                                className="opacity-75"
                                fill="currentColor"
                                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                              />
                            </svg>
                            生成中
                          </span>
                        ) : (
                          "更新する"
                        )}
                      </button>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteState({
                            question,
                            deleting: false,
                            error: null,
                          });
                        }}
                        aria-label={`「${question.tagLine}」を削除する`}
                        className="px-3 py-1 bg-destructive text-destructive-foreground rounded-full text-sm font-medium hover:bg-destructive/90"
                        type="button"
                      >
                        削除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-6 text-center text-muted-foreground text-sm border border-dashed border-border rounded-lg">
            <p>まだ重要論点が生成されていません</p>
            <p className="mt-2 text-sm">
              上部の「生成する」ボタンから生成できます
            </p>
          </div>
        )}
      </div>

      {/* 論点の削除の確認ダイアログ（issue #272） */}
      <Dialog
        open={deleteState !== null}
        onOpenChange={(open) => {
          // 削除の処理中は閉じない（完了時に、閉じた後の別の論点の確認を上書きしないため）
          if (!open && !deleteState?.deleting) setDeleteState(null);
        }}
      >
        {deleteState && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>重要論点を削除</DialogTitle>
              <DialogDescription>
                「{deleteState.question.questionText}
                」を削除します。この論点の論点まとめ・イラストまとめ・市民意見レポートなどと「気になる」も削除され、元に戻せません。
              </DialogDescription>
            </DialogHeader>
            {themeStatus === "active" && (
              <p className="text-sm text-destructive">
                このテーマは意見募集中です。参加者はこの論点で会話できなくなります。これまでの会話と、そこから集めた意見はテーマに残ります。
              </p>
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
                onClick={handleDeleteQuestion}
                disabled={deleteState.deleting}
              >
                {deleteState.deleting ? "削除中..." : "削除する"}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
};

export default SharpQuestionsPanel;
