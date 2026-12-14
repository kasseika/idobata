/**
 * テーマの重要論点パネル
 *
 * テーマ編集ページの「重要論点」タブに表示する。重要論点の生成と一覧表示、
 * 論点ごとのイラストまとめ・論点まとめ・市民意見レポートの生成を行う。
 * 一覧には論点ごとの「気になる」の数（issue #178）も表示する。
 * 生成した論点は下書きになり、参加者には表示されない（issue #272）。管理者は下書きの論点を、
 * 確認ダイアログを経て公開・削除できる。公開した論点は参加者が見ているため削除できない。
 * 下書きの論点では、イラストまとめ・論点まとめ・市民意見レポートを生成できない（公開してから生成する）。
 * 公開中の論点は、理由を書いて取り下げられる。取り下げた論点と記録は残り、テーマの設定に従って
 * 参加者に理由とともに表示される。取り下げた論点でも生成はできない。
 * 論点がある状態で生成すると「作り直し」になり、古い下書きは新しい論点に置き換わる（issue #293）。
 * 公開中の論点はそのまま残るため、下書きを公開する確認ダイアログで、古い公開中の論点をまとめて取り下げられる。
 *
 * 注意: ここでの操作は API をすぐに呼び出す。テーマ設定のフォームの保存とは関係しない。
 */
import React, { useEffect, useRef, useState } from "react";
import type { FC } from "react";
import { apiClient } from "../../services/api/apiClient";
import type { Question } from "../../services/api/types";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";

interface SharpQuestionsPanelProps {
  /** 重要論点を扱うテーマの ID */
  themeId: string;
}

/** 下書きの論点に対する、確認が必要な操作の種類 */
type DraftQuestionAction = "publish" | "delete";

/** 下書きの論点の操作ごとの、確認ダイアログの文言 */
const DRAFT_QUESTION_ACTIONS: Record<
  DraftQuestionAction,
  {
    title: string;
    /** 確認ダイアログで、論点の文に続けて伝える内容 */
    consequence: string;
    confirmLabel: string;
    runningLabel: string;
    errorMessage: string;
    variant: "default" | "destructive";
  }
> = {
  publish: {
    title: "重要論点を公開",
    consequence:
      "を公開します。公開すると参加者に表示され、削除できなくなります。「その他の意見」を生成済みの場合、この論点で扱われる意見が残って見えることがあるため、公開した後に「その他の意見」を作り直すと反映されます。",
    confirmLabel: "公開する",
    runningLabel: "公開しています...",
    errorMessage: "重要論点の公開に失敗しました。",
    variant: "default",
  },
  delete: {
    title: "重要論点を削除",
    consequence:
      "を削除します。この論点の論点まとめ・イラストまとめ・市民意見レポートなどと「気になる」も削除され、元に戻せません。",
    confirmLabel: "削除する",
    runningLabel: "削除中...",
    errorMessage: "重要論点の削除に失敗しました。",
    variant: "destructive",
  },
};

/** 下書きの論点の操作の確認ダイアログの状態（null は閉じている） */
interface PendingAction {
  action: DraftQuestionAction;
  question: Question;
  /** 公開と同時に取り下げる公開中の論点の ID（issue #293。公開のときだけ使う） */
  withdrawQuestionIds: string[];
  /** 公開と同時に取り下げるときの理由（同上） */
  withdrawalReason: string;
  running: boolean;
  error: string | null;
}

/**
 * 下書きの論点の操作の確認ダイアログを開いた直後の状態を作る
 *
 * 注意: 公開と同時に取り下げる論点は、既定では何も選ばない（issue #293）。
 */
const createPendingAction = (
  action: DraftQuestionAction,
  question: Question
): PendingAction => ({
  action,
  question,
  withdrawQuestionIds: [],
  withdrawalReason: "",
  running: false,
  error: null,
});

/**
 * 下書きの論点かを判定する
 *
 * 注意: 状態を持たない以前の論点は、公開中として扱う（下書きではない）。
 */
const isDraftQuestion = (question: Question): boolean =>
  question.status === "draft";

/**
 * 取り下げた論点かを判定する（issue #272）
 */
const isWithdrawnQuestion = (question: Question): boolean =>
  question.status === "withdrawn";

/**
 * 参加者が会話・「気になる」できる公開中の論点かを判定する（状態を持たない以前の論点を含む）
 */
const isActiveQuestion = (question: Question): boolean =>
  !isDraftQuestion(question) && !isWithdrawnQuestion(question);

/**
 * イラストまとめ・論点まとめ・市民意見レポートを生成できない論点かを判定する
 *
 * 下書き（公開前）と取り下げた論点では生成できない。バックエンドも 409 で拒否する。
 */
const isGenerationBlocked = (question: Question): boolean =>
  isDraftQuestion(question) || isWithdrawnQuestion(question);

/** サーバーが業務上の決まりで操作を断ったときの HTTP ステータス */
const HTTP_STATUS_CONFLICT = 409;

/**
 * 公開・削除・取り下げの失敗を、ダイアログに出す文にする
 *
 * サーバーが決まりで断った場合（409。削除の途中・公開済み・取り下げ済みなど）は、
 * 管理者向けに書かれた理由をそのまま出す。それ以外（通信の失敗・サーバーの不具合）は、操作ごとの決まった文を出す。
 */
const describeActionError = (
  error: { status?: number; message: string },
  fallbackMessage: string
): string =>
  error.status === HTTP_STATUS_CONFLICT ? error.message : fallbackMessage;

/** 取り下げの理由の上限の文字数。バックエンドの上限（MAX_WITHDRAWAL_REASON_LENGTH）と同じ値にする */
const MAX_WITHDRAWAL_REASON_LENGTH = 500;

/** 公開中の論点の取り下げの確認ダイアログの状態（null は閉じている） */
interface PendingWithdrawal {
  question: Question;
  /** 入力中の取り下げの理由 */
  reason: string;
  running: boolean;
  error: string | null;
}

/**
 * 取り下げた日時を「2026年12月1日」の形の日本時間の日付にする
 */
const formatWithdrawalDate = (withdrawnAt: string): string =>
  new Date(withdrawnAt).toLocaleDateString("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Asia/Tokyo",
  });

const SharpQuestionsPanel: FC<SharpQuestionsPanelProps> = ({ themeId }) => {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(
    null
  );
  const [isLoadingQuestions, setIsLoadingQuestions] = useState(false);
  // 表示中のテーマの論点一覧を読み込めたか。読み込めるまでは生成ボタンを押させない
  // （下書きの数を確かめずに、確認なしで作り直さないため。issue #293）
  const [hasLoadedQuestions, setHasLoadedQuestions] = useState(false);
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
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(
    null
  );
  const [pendingWithdrawal, setPendingWithdrawal] =
    useState<PendingWithdrawal | null>(null);
  // 下書きを置き換える作り直しの確認ダイアログを開いているか（issue #293）
  const [isRegenerationDialogOpen, setIsRegenerationDialogOpen] =
    useState(false);
  // 重要論点ごとの「気になる」の数（issue #178）。未取得・取得失敗のときは null
  const [likeCounts, setLikeCounts] = useState<Record<string, number> | null>(
    null
  );
  const [likeCountsError, setLikeCountsError] = useState<string | null>(null);
  // 最新の読み込み（論点一覧と「気になる」の数）の番号。古い読み込みの応答で、新しい結果を上書きしないために使う
  const latestLoadRequestRef = useRef(0);
  // 表示中のテーマ。生成の応答が届いた時点で、別のテーマに切り替わっていないかを確かめるために使う
  const currentThemeIdRef = useRef(themeId);
  // 最新の公開・削除の操作の番号。テーマを切り替えたら進め、古い操作の応答を画面に反映しないために使う
  const latestActionRequestRef = useRef(0);

  useEffect(() => {
    currentThemeIdRef.current = themeId;
    // 前のテーマの論点を、切り替え後のテーマで公開・削除できる状態を残さない。
    // 前のテーマで始めた操作の応答も、切り替え後（同じテーマに戻った後を含む）には反映しない
    setPendingAction(null);
    setPendingWithdrawal(null);
    setIsRegenerationDialogOpen(false);
    // 前のテーマの生成の応答は切り替え後には反映しないため、生成中の表示もここで戻す
    setIsGeneratingQuestions(false);
    latestActionRequestRef.current += 1;
    fetchQuestions(themeId);
  }, [themeId]);

  const fetchQuestions = async (themeId: string) => {
    setIsLoadingQuestions(true);
    setHasLoadedQuestions(false);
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
    setHasLoadedQuestions(true);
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

  /** 一覧にある下書きの論点の数（作り直すと、新しい論点に置き換わる） */
  const draftQuestionCount = questions.filter(isDraftQuestion).length;
  /** 公開と同時に取り下げられる、公開中の論点（issue #293） */
  const activeQuestions = questions.filter(isActiveQuestion);

  /**
   * 生成ボタンを押したときの処理（issue #293）
   *
   * 下書きがあるときは、置き換わることを確認ダイアログで伝えてから作り直す。
   * 下書きが無いとき（論点が無い・公開中の論点だけ）は、何も消えないため確認せずに生成する。
   */
  const handleGenerateButtonClick = () => {
    if (draftQuestionCount > 0) {
      setIsRegenerationDialogOpen(true);
      return;
    }
    void handleGenerateQuestions();
  };

  /**
   * 重要論点を作り直し（論点が無ければ生成し）、一覧を読み直す（issue #293）
   *
   * 注意: API は生成が終わってから応答する。応答を待つ間に別のテーマへ切り替えた場合は、
   *       結果を出さず、前のテーマも読み直さない。
   */
  const handleGenerateQuestions = async () => {
    setIsRegenerationDialogOpen(false);
    setIsGeneratingQuestions(true);
    setQuestionsError(null);
    setSuccessMessage(null);

    const result = await apiClient.generateQuestions(themeId);
    // 応答を待つ間に別のテーマへ切り替わった場合は、切り替え後の画面に結果を出さない
    if (currentThemeIdRef.current !== themeId) {
      return;
    }
    setIsGeneratingQuestions(false);

    if (result.isErr()) {
      console.error("Failed to generate questions:", result.error);
      setQuestionsError(
        describeActionError(result.error, "重要論点の生成に失敗しました。")
      );
      return;
    }

    setSuccessMessage(
      `重要論点を生成しました（新しい論点 ${result.value.savedCount} 件、置き換えた下書き ${result.value.replacedDraftCount} 件）。公開するまで参加者には表示されません。`
    );
    await fetchQuestions(themeId);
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
   * 確認ダイアログで確認した下書きの論点を公開または削除し、一覧を読み直す（issue #272）
   *
   * 注意: 失敗したときはダイアログを開いたままエラーを表示し、再実行できるようにする。
   *       テーマを切り替えるとダイアログは閉じ、切り替える前に始めた操作の応答は、
   *       同じテーマに戻った後に届いても無視する。
   */
  const handleConfirmAction = async () => {
    if (pendingAction === null) return;
    const requestId = ++latestActionRequestRef.current;
    setPendingAction({ ...pendingAction, running: true, error: null });
    const { action, question, withdrawQuestionIds, withdrawalReason } =
      pendingAction;

    // 結果は、公開した後の取り下げに失敗した論点の ID にそろえる（削除と、取り下げない公開では常に空）
    const result =
      action === "delete"
        ? (await apiClient.deleteQuestion(themeId, question._id)).map(
            (): string[] => []
          )
        : (
            await (withdrawQuestionIds.length > 0
              ? apiClient.publishQuestion(themeId, question._id, {
                  questionIds: withdrawQuestionIds,
                  reason: withdrawalReason.trim(),
                })
              : apiClient.publishQuestion(themeId, question._id))
          ).map((response) => response.failedWithdrawalQuestionIds);
    // 応答を待つ間にテーマを切り替えた場合は、切り替え後の画面に結果を出さず、前のテーマも読み直さない
    if (requestId !== latestActionRequestRef.current) {
      return;
    }
    if (result.isErr()) {
      console.error(
        "Failed to %s question %s:",
        action,
        question._id,
        result.error
      );
      setPendingAction({
        ...pendingAction,
        running: false,
        error: describeActionError(
          result.error,
          DRAFT_QUESTION_ACTIONS[action].errorMessage
        ),
      });
      return;
    }

    setPendingAction(null);
    if (action === "delete" && selectedQuestionId === question._id) {
      setSelectedQuestionId(null);
    }
    // 公開した後の取り下げに失敗した論点は、個別に取り下げ直してもらう（issue #293）。
    // 一覧の読み直しはエラー表示を消すため、論点の文は読み直す前の一覧から取り、表示は読み直した後に出す
    const failedIds = result.value;
    // 一覧に見つからない論点があっても、失敗を伝えないことがないよう、件数で補う
    const failedTexts =
      questions
        .filter((candidate) => failedIds.includes(candidate._id))
        .map((candidate) => `「${candidate.questionText}」`)
        .join("、") || `${failedIds.length} 件`;
    await fetchQuestions(themeId);
    if (failedIds.length > 0 && requestId === latestActionRequestRef.current) {
      setQuestionsError(
        `論点を公開しましたが、次の論点の取り下げに失敗しました: ${failedTexts}。一覧の「取り下げる」から取り下げ直してください。`
      );
    }
  };

  /**
   * 公開と同時に取り下げる論点の選択を切り替える（issue #293）
   */
  const toggleWithdrawOnPublish = (questionId: string) => {
    if (pendingAction === null) return;
    const selected = pendingAction.withdrawQuestionIds.includes(questionId);
    setPendingAction({
      ...pendingAction,
      withdrawQuestionIds: selected
        ? pendingAction.withdrawQuestionIds.filter((id) => id !== questionId)
        : [...pendingAction.withdrawQuestionIds, questionId],
    });
  };

  /**
   * 確認ダイアログで書いた理由で公開中の論点を取り下げ、一覧を読み直す（issue #272）
   *
   * 注意: 失敗したときはダイアログを開いたまま、書いた理由を残してエラーを表示する。
   *       テーマを切り替えた後に届いた応答は、公開・削除と同じく無視する。
   */
  const handleConfirmWithdrawal = async () => {
    if (pendingWithdrawal === null) return;
    const reason = pendingWithdrawal.reason.trim();
    if (reason.length === 0) return;
    const requestId = ++latestActionRequestRef.current;
    setPendingWithdrawal({ ...pendingWithdrawal, running: true, error: null });

    const result = await apiClient.withdrawQuestion(
      themeId,
      pendingWithdrawal.question._id,
      reason
    );
    if (requestId !== latestActionRequestRef.current) {
      return;
    }
    if (result.isErr()) {
      console.error(
        "Failed to withdraw question %s:",
        pendingWithdrawal.question._id,
        result.error
      );
      setPendingWithdrawal({
        ...pendingWithdrawal,
        running: false,
        error: describeActionError(
          result.error,
          "重要論点の取り下げに失敗しました。"
        ),
      });
      return;
    }

    setPendingWithdrawal(null);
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
            <p className="text-sm text-muted-foreground">
              生成した論点は下書きになり、公開するまで参加者には表示されません
            </p>
            <p className="text-sm text-muted-foreground">
              作り直すと、前の下書きは新しい論点に置き換わります。公開中の論点はそのまま残り、下書きを公開するときにまとめて取り下げられます
            </p>
          </div>
          <button
            onClick={handleGenerateButtonClick}
            disabled={
              isGeneratingQuestions || isLoadingQuestions || !hasLoadedQuestions
            }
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
              "作り直す"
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
                    状態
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
                      {isDraftQuestion(question) ? (
                        <div className="flex items-center gap-2">
                          <span className="px-3 py-1 bg-muted text-muted-foreground rounded-full text-sm font-medium">
                            下書き
                          </span>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setPendingAction(
                                createPendingAction("publish", question)
                              );
                            }}
                            aria-label={`「${question.tagLine}」を公開する`}
                            className="px-3 py-1 bg-primary text-primary-foreground rounded-full text-sm font-medium hover:bg-primary/90"
                            type="button"
                          >
                            公開する
                          </button>
                        </div>
                      ) : isWithdrawnQuestion(question) ? (
                        <div className="flex flex-col items-start gap-1 whitespace-normal">
                          <span className="px-3 py-1 bg-muted text-muted-foreground rounded-full text-sm font-medium">
                            取り下げ済み
                          </span>
                          {question.withdrawal && (
                            <p className="text-xs text-muted-foreground max-w-xs">
                              {formatWithdrawalDate(
                                question.withdrawal.withdrawnAt
                              )}
                              ・理由: {question.withdrawal.reason}
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="px-3 py-1 bg-success/20 text-success-foreground rounded-full text-sm font-medium">
                            公開中
                          </span>
                          {/* 公開中の論点は削除できないため、理由を書いて取り下げる */}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setPendingWithdrawal({
                                question,
                                reason: "",
                                running: false,
                                error: null,
                              });
                            }}
                            aria-label={`「${question.tagLine}」を取り下げる`}
                            className="px-3 py-1 border border-input rounded-full text-sm font-medium hover:bg-muted"
                            type="button"
                          >
                            取り下げる
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedQuestionId(question._id);
                          handleGenerateVisualReport(question._id);
                        }}
                        disabled={
                          isGenerationBlocked(question) ||
                          isGeneratingVisualReport[question._id]
                        }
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
                        disabled={
                          isGenerationBlocked(question) ||
                          isGeneratingDebateAnalysis[question._id]
                        }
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
                        disabled={
                          isGenerationBlocked(question) ||
                          isGeneratingReports[question._id]
                        }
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
                      {/* 公開中の論点は参加者が見ているため削除できない */}
                      {isDraftQuestion(question) && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingAction(
                              createPendingAction("delete", question)
                            );
                          }}
                          aria-label={`「${question.tagLine}」を削除する`}
                          className="px-3 py-1 bg-destructive text-destructive-foreground rounded-full text-sm font-medium hover:bg-destructive/90"
                          type="button"
                        >
                          削除
                        </button>
                      )}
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

      {/* 下書きの論点の公開・削除の確認ダイアログ（issue #272） */}
      <Dialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          // 処理中は閉じない（完了時に、閉じた後の別の論点の確認を上書きしないため）
          if (!open && !pendingAction?.running) setPendingAction(null);
        }}
      >
        {pendingAction && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {DRAFT_QUESTION_ACTIONS[pendingAction.action].title}
              </DialogTitle>
              <DialogDescription>
                「{pendingAction.question.questionText}」
                {DRAFT_QUESTION_ACTIONS[pendingAction.action].consequence}
              </DialogDescription>
            </DialogHeader>
            {/* 公開と同時に、古い公開中の論点をまとめて取り下げる（issue #293） */}
            {pendingAction.action === "publish" &&
              activeQuestions.length > 0 && (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium mb-1">
                    あわせて取り下げる公開中の論点（任意）
                  </legend>
                  <p className="text-xs text-muted-foreground">
                    作り直す前の論点など、この論点と入れ替える論点を選ぶと、公開と同時に取り下げます。取り下げは元に戻せません。
                  </p>
                  <ul className="space-y-1 max-h-48 overflow-y-auto">
                    {activeQuestions.map((candidate) => (
                      <li key={candidate._id}>
                        <label className="flex items-start gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={pendingAction.withdrawQuestionIds.includes(
                              candidate._id
                            )}
                            onChange={() =>
                              toggleWithdrawOnPublish(candidate._id)
                            }
                            disabled={pendingAction.running}
                            aria-label={`「${candidate.questionText}」を取り下げる`}
                          />
                          <span>{candidate.questionText}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                  {pendingAction.withdrawQuestionIds.length > 0 && (
                    <div>
                      <label
                        htmlFor="publishWithdrawalReason"
                        className="block text-sm font-medium mb-1"
                      >
                        取り下げの理由
                      </label>
                      <textarea
                        id="publishWithdrawalReason"
                        value={pendingAction.withdrawalReason}
                        onChange={(e) =>
                          setPendingAction({
                            ...pendingAction,
                            withdrawalReason: e.target.value,
                          })
                        }
                        readOnly={pendingAction.running}
                        maxLength={MAX_WITHDRAWAL_REASON_LENGTH}
                        rows={3}
                        className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm"
                      />
                      <p className="text-xs text-muted-foreground mt-1">
                        選んだ論点すべてに、この理由を記録します。理由と日付は、テーマの設定に従って参加者に表示されます。
                        {pendingAction.withdrawalReason.length}/
                        {MAX_WITHDRAWAL_REASON_LENGTH}字
                      </p>
                    </div>
                  )}
                </fieldset>
              )}
            {pendingAction.error && (
              <p className="text-destructive text-sm" role="alert">
                {pendingAction.error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPendingAction(null)}
                disabled={pendingAction.running}
              >
                キャンセル
              </Button>
              <Button
                type="button"
                variant={DRAFT_QUESTION_ACTIONS[pendingAction.action].variant}
                onClick={handleConfirmAction}
                disabled={
                  pendingAction.running ||
                  // 取り下げる論点を選んだら、理由が必須
                  (pendingAction.withdrawQuestionIds.length > 0 &&
                    pendingAction.withdrawalReason.trim().length === 0)
                }
              >
                {pendingAction.running
                  ? DRAFT_QUESTION_ACTIONS[pendingAction.action].runningLabel
                  : DRAFT_QUESTION_ACTIONS[pendingAction.action].confirmLabel}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      {/* 公開中の論点の取り下げの確認ダイアログ（issue #272） */}
      <Dialog
        open={pendingWithdrawal !== null}
        onOpenChange={(open) => {
          // 処理中は閉じない（完了時に、閉じた後の別の論点の確認を上書きしないため）
          if (!open && !pendingWithdrawal?.running) setPendingWithdrawal(null);
        }}
      >
        {pendingWithdrawal && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>重要論点を取り下げ</DialogTitle>
              <DialogDescription>
                「{pendingWithdrawal.question.questionText}
                」を取り下げます。新しい会話やレポートの対象から外れますが、論点とこれまでの意見は残ります。
                取り下げの理由と日付は、テーマの設定に従って参加者に表示されます。元に戻せません。
                「その他の意見」を生成済みの場合、取り下げた後に「その他の意見」を作り直すと、この論点で扱っていた意見が加わります。
              </DialogDescription>
            </DialogHeader>
            <div>
              <label
                htmlFor="withdrawalReason"
                className="block text-sm font-medium mb-1"
              >
                取り下げの理由
              </label>
              <textarea
                id="withdrawalReason"
                value={pendingWithdrawal.reason}
                onChange={(e) =>
                  setPendingWithdrawal({
                    ...pendingWithdrawal,
                    reason: e.target.value,
                  })
                }
                readOnly={pendingWithdrawal.running}
                maxLength={MAX_WITHDRAWAL_REASON_LENGTH}
                rows={4}
                className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring text-sm"
              />
              <p className="text-xs text-muted-foreground mt-1">
                {pendingWithdrawal.reason.length}/{MAX_WITHDRAWAL_REASON_LENGTH}
                字
              </p>
            </div>
            {pendingWithdrawal.error && (
              <p className="text-destructive text-sm" role="alert">
                {pendingWithdrawal.error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPendingWithdrawal(null)}
                disabled={pendingWithdrawal.running}
              >
                キャンセル
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={handleConfirmWithdrawal}
                disabled={
                  pendingWithdrawal.running ||
                  pendingWithdrawal.reason.trim().length === 0
                }
              >
                {pendingWithdrawal.running
                  ? "取り下げています..."
                  : "取り下げる"}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      {/* 下書きを置き換える作り直しの確認ダイアログ（issue #293） */}
      <Dialog
        open={isRegenerationDialogOpen}
        onOpenChange={(open) => {
          if (!open) setIsRegenerationDialogOpen(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重要論点を作り直す</DialogTitle>
            <DialogDescription>
              重要論点を生成し直します。いまの下書き {draftQuestionCount}{" "}
              件は削除され、新しい論点に置き換わります。公開中の論点はそのまま残ります。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsRegenerationDialogOpen(false)}
            >
              キャンセル
            </Button>
            <Button type="button" onClick={handleGenerateQuestions}>
              作り直す
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SharpQuestionsPanel;
