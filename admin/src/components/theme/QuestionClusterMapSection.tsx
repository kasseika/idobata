/**
 * 重要論点の散布図のセクション（issue #301）
 *
 * 目的: クラスタリング方式で重要論点を作ったときの意見の散布図と、まとまりごとの表（凡例）を、
 *       テーマ編集の「重要論点」タブに表示する。管理者が、どのまとまりが論点になり、
 *       どのまとまりが下限に届かず論点にならなかったかを確かめられるようにする。
 * 仕様:
 *   - 論点が1件でも残っている、最新のクラスタリングの記録を表示する（API が選ぶ）
 *   - 記録が無ければ（LLM 方式で作った論点しか無いなど）、クラスタリング方式で作ると表示されることを案内する
 *   - 論点のセットが変わったら（reloadKey が変わったら）読み込み直す
 *   - 最小寄与人数を設定したテーマでは、API が意見の文を返さないため、そのことを伝える（issue #146）
 * 注意: 表は散布図の凡例を兼ね、色だけに頼らずに、まとまりの内容を読めるようにする。
 */
import { useEffect, useState } from "react";
import type { FC } from "react";
import { apiClient } from "../../services/api/apiClient";
import type {
  ClusterMapCluster,
  Question,
  QuestionClusterMap,
} from "../../services/api/types";
import QuestionClusterScatterPlot, {
  buildLegendEntries,
} from "./QuestionClusterScatterPlot";

/** 論点の状態の表示名 */
const QUESTION_STATUS_LABELS: Record<
  NonNullable<Question["status"]>,
  string
> = {
  draft: "下書き",
  published: "公開中",
  withdrawn: "取り下げ",
};

/** 読み込みの状態 */
type LoadState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "loaded"; clusterMap: QuestionClusterMap | null };

/** 論点にしなかった理由（下限）を、テーマの数え方に合わせて書く */
const describeThreshold = (threshold: QuestionClusterMap["threshold"]) =>
  threshold.kind === "writers"
    ? `書き手が${threshold.min}人に届かない`
    : `意見が${threshold.min}件に届かない`;

/** まとまりの論点の欄に書く内容 */
const QuestionCell: FC<{
  cluster: ClusterMapCluster;
  threshold: QuestionClusterMap["threshold"];
}> = ({ cluster, threshold }) => {
  switch (cluster.question.kind) {
    case "exists":
      return (
        <>
          <span className="mr-2 inline-block rounded border border-border px-1.5 text-xs text-muted-foreground">
            {QUESTION_STATUS_LABELS[cluster.question.status]}
          </span>
          {cluster.question.questionText}
        </>
      );
    case "deleted":
      return (
        <span className="text-muted-foreground">
          論点を作ったが、破棄された
        </span>
      );
    case "none":
      return (
        <span className="text-muted-foreground">
          {`論点にしなかった（${describeThreshold(threshold)}）`}
        </span>
      );
    default: {
      const exhaustive: never = cluster.question;
      return exhaustive;
    }
  }
};

interface QuestionClusterMapSectionProps {
  themeId: string;
  /** 論点のセットが変わったことを伝える値。変わったら読み込み直す */
  reloadKey: unknown;
}

const QuestionClusterMapSection: FC<QuestionClusterMapSectionProps> = ({
  themeId,
  reloadKey,
}) => {
  const [state, setState] = useState<LoadState>({ kind: "loading" });

  // reloadKey は値そのものを使わず、変わったことだけを読み込み直しの合図にする
  useEffect(() => {
    // テーマの切り替え・読み込み直しが重なったときに、古い応答で上書きしない
    let isCurrent = true;
    setState({ kind: "loading" });
    apiClient.getQuestionClusterMap(themeId).then((result) => {
      if (!isCurrent) {
        return;
      }
      if (result.isErr()) {
        console.error("Failed to fetch question cluster map:", result.error);
        setState({ kind: "error" });
        return;
      }
      setState({ kind: "loaded", clusterMap: result.value });
    });
    return () => {
      isCurrent = false;
    };
  }, [themeId, reloadKey]);

  return (
    <section className="mt-8" aria-labelledby="question-cluster-map-heading">
      <h3
        id="question-cluster-map-heading"
        className="text-lg font-semibold mb-2 text-primary-dark"
      >
        意見の散布図（クラスタリング方式）
      </h3>
      <QuestionClusterMapBody state={state} />
    </section>
  );
};

/** 読み込みの状態に応じた本文 */
const QuestionClusterMapBody: FC<{ state: LoadState }> = ({ state }) => {
  if (state.kind === "loading") {
    return <p className="text-sm text-muted-foreground">読み込み中...</p>;
  }
  if (state.kind === "error") {
    return (
      <p className="text-sm text-destructive">
        意見の散布図の読み込みに失敗しました。
      </p>
    );
  }
  const { clusterMap } = state;
  if (clusterMap === null) {
    return (
      <p className="p-4 text-sm text-muted-foreground border border-dashed border-border rounded-lg">
        クラスタリング方式で重要論点を作ると、意見のまとまりと論点の対応を散布図で確かめられます。
      </p>
    );
  }

  const entries = buildLegendEntries(clusterMap.clusters);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {`${new Date(clusterMap.createdAt).toLocaleString("ja-JP")} に論点を作ったときのクラスタリングの結果です（埋め込みモデル: ${clusterMap.embeddingModel}）。`}
        点の1つが1件の意見で、位置が近いほど内容の近い意見です。縦横の軸そのものに意味はありません。
      </p>
      {clusterMap.opinionTextsHidden && (
        <p className="text-sm text-muted-foreground">
          最小寄与人数を設定したテーマのため、意見の文は表示しません。
        </p>
      )}
      <QuestionClusterScatterPlot clusterMap={clusterMap} entries={entries} />
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="min-w-full divide-y divide-border text-sm">
          <thead className="bg-muted">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                まとまり
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                論点
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                意見
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                書き手
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {entries.map((entry) => (
              <tr key={entry.cluster.label}>
                <td className="px-3 py-2 whitespace-nowrap">
                  <span
                    aria-hidden="true"
                    className="mr-2 inline-block h-3 w-3 rounded-full align-middle"
                    style={{ backgroundColor: entry.color }}
                  />
                  {entry.name ?? "—"}
                </td>
                <td className="px-3 py-2">
                  <QuestionCell
                    cluster={entry.cluster}
                    threshold={clusterMap.threshold}
                  />
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {`${entry.cluster.problemCount}件`}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {/* 書き手が分からない意見（インポート由来など）は人数に数えないため、0 人は「分からない」を表す */}
                  {entry.cluster.writerCount > 0
                    ? `${entry.cluster.writerCount}人`
                    : "不明"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default QuestionClusterMapSection;
