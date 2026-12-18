/**
 * 重要論点の散布図（SVG。issue #301）
 *
 * 目的: クラスタリング方式で作った重要論点について、意見ごとの2次元の座標を点で描き、
 *       どの意見がどのまとまりに入り、どのまとまりが論点になったかを見られるようにする（広聴AIの散布図にならう）。
 * 仕様:
 *   - いま残っている論点のまとまりは、意見の多い順に「論点1」「論点2」…と番号を付け、決まった順の色で描く。
 *     まとまりの上（中心の真上、いちばん上の点のさらに上）に番号の札を添え、色だけに頼らない。札で点を隠さないため
 *   - 論点にしなかったまとまりと、論点を作ったが破棄されたまとまりは、灰色で描く（先に描き、色の点の下にする）
 *   - 点にカーソルを合わせると、意見の文とまとまりを出す
 *   - 座標は縦横を同じ縮尺で描く（UMAP の距離の比を崩さないため）。軸の目盛りは描かない（軸そのものに意味が無いため）
 * 注意: 色の順は、色覚の違いでも隣り合う色を見分けやすい順に並べた固定の順で、使い回さない。
 *       8つを超える論点のまとまりは、同じ濃い灰色にする（番号で見分ける）。
 */
import { useState } from "react";
import type { FC } from "react";
import type {
  ClusterMapCluster,
  QuestionClusterMap,
} from "../../services/api/types";

/** 論点のまとまりに使う色（固定の順。色覚の違いでも隣り合う色を見分けやすい順） */
const QUESTION_CLUSTER_COLORS = [
  "#257de0",
  "#f47230",
  "#00b894",
  "#f2a600",
  "#ee7fac",
  "#008a17",
  "#6a4ce2",
  "#ec4647",
] as const;

/** 9つ目以降の論点のまとまりの色（番号で見分ける） */
const OVERFLOW_QUESTION_COLOR = "#666666";

/** 論点にしなかった・破棄されたまとまりの色 */
const INACTIVE_CLUSTER_COLOR = "#c2c2c2";

/** SVG の描画領域（viewBox）の大きさと余白 */
const PLOT_WIDTH = 640;
const PLOT_HEIGHT = 400;
const PLOT_PADDING = 28;

/** 点の半径と、重なった点を見分けるための白い縁の太さ */
const POINT_RADIUS = 5;
const POINT_RING_WIDTH = 1.5;

/** まとまりの上に添える番号の札の大きさと、いちばん上の点との間隔 */
const BADGE_WIDTH = 44;
const BADGE_HEIGHT = 20;
const BADGE_GAP = 4;

/** 散布図と凡例で共有する、まとまりごとの表示 */
interface ClusterLegendEntry {
  cluster: ClusterMapCluster;
  /** いま残っている論点のまとまりの名前（「論点1」など）。それ以外は null */
  name: string | null;
  color: string;
}

/**
 * まとまりを凡例の順に並べ、名前と色を決める
 *
 * 順番: いま残っている論点のまとまり（意見の多い順）→ 破棄された論点のまとまり → 論点にしなかったまとまり
 */
export const buildLegendEntries = (
  clusters: ClusterMapCluster[]
): ClusterLegendEntry[] => {
  const bySizeDesc = (a: ClusterMapCluster, b: ClusterMapCluster) =>
    b.problemCount - a.problemCount;
  const ofKind = (kind: ClusterMapCluster["question"]["kind"]) =>
    clusters
      .filter((cluster) => cluster.question.kind === kind)
      .sort(bySizeDesc);

  return [
    ...ofKind("exists").map((cluster, index) => ({
      cluster,
      name: `論点${index + 1}`,
      color: QUESTION_CLUSTER_COLORS[index] ?? OVERFLOW_QUESTION_COLOR,
    })),
    ...[...ofKind("deleted"), ...ofKind("none")].map((cluster) => ({
      cluster,
      name: null,
      color: INACTIVE_CLUSTER_COLOR,
    })),
  ];
};

/** 座標を SVG の描画領域に収める変換を作る（縦横を同じ縮尺にし、中央に寄せる。y は上を正にする） */
const createProjection = (points: QuestionClusterMap["points"]) => {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  // 全部の点が同じ位置のときに 0 で割らないよう、幅が 0 なら 1 とみなす
  const rangeX = Math.max(...xs) - minX || 1;
  const rangeY = Math.max(...ys) - minY || 1;
  const scale = Math.min(
    (PLOT_WIDTH - PLOT_PADDING * 2) / rangeX,
    (PLOT_HEIGHT - PLOT_PADDING * 2) / rangeY
  );
  const offsetX = (PLOT_WIDTH - rangeX * scale) / 2;
  const offsetY = (PLOT_HEIGHT - rangeY * scale) / 2;
  return (x: number, y: number) => ({
    px: offsetX + (x - minX) * scale,
    py: PLOT_HEIGHT - (offsetY + (y - minY) * scale),
  });
};

interface QuestionClusterScatterPlotProps {
  clusterMap: QuestionClusterMap;
  /** buildLegendEntries で作った、まとまりごとの名前と色 */
  entries: ClusterLegendEntry[];
}

const QuestionClusterScatterPlot: FC<QuestionClusterScatterPlotProps> = ({
  clusterMap,
  entries,
}) => {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const entryByLabel = new Map(
    entries.map((entry) => [entry.cluster.label, entry])
  );
  const project = createProjection(clusterMap.points);

  const projectedPoints = clusterMap.points.map((point, index) => {
    const entry = entryByLabel.get(point.label);
    return {
      ...point,
      ...project(point.x, point.y),
      index,
      color: entry?.color ?? INACTIVE_CLUSTER_COLOR,
      isQuestion: entry?.name != null,
    };
  });
  // 灰色の点を先に描き、論点の色の点を上に重ねる
  const drawOrder = [
    ...projectedPoints.filter((point) => !point.isQuestion),
    ...projectedPoints.filter((point) => point.isQuestion),
  ];

  // 論点のまとまりの中心（点の平均）の真上、いちばん上の点より上に番号の札を置く。
  // 図の上端からはみ出す場合は、上端に収める
  const badges = entries.flatMap((entry) => {
    const members = projectedPoints.filter(
      (point) => point.label === entry.cluster.label
    );
    if (entry.name === null || members.length === 0) {
      return [];
    }
    const centerX =
      members.reduce((sum, point) => sum + point.px, 0) / members.length;
    const topY = Math.min(...members.map((point) => point.py));
    const centerY = Math.max(
      BADGE_HEIGHT / 2,
      topY - POINT_RADIUS - BADGE_GAP - BADGE_HEIGHT / 2
    );
    return [{ name: entry.name, color: entry.color, centerX, centerY }];
  });

  const hovered =
    hoveredIndex === null ? null : (projectedPoints[hoveredIndex] ?? null);
  const hoveredEntry = hovered ? entryByLabel.get(hovered.label) : undefined;

  return (
    <div className="relative max-w-3xl">
      <svg
        role="img"
        aria-label={`意見 ${clusterMap.points.length} 件の散布図。まとまりごとの内容は下の表にあります`}
        viewBox={`0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}`}
        className="w-full h-auto rounded-lg border border-border bg-white"
        onMouseLeave={() => setHoveredIndex(null)}
      >
        {drawOrder.map((point) => (
          <circle
            key={point.index}
            data-opinion-point=""
            data-label={point.label}
            cx={point.px}
            cy={point.py}
            r={hoveredIndex === point.index ? POINT_RADIUS + 2 : POINT_RADIUS}
            fill={point.color}
            stroke="#ffffff"
            strokeWidth={POINT_RING_WIDTH}
            onMouseEnter={() => setHoveredIndex(point.index)}
          />
        ))}
        {badges.map((badge) => (
          <g
            key={badge.name}
            data-cluster-badge=""
            pointerEvents="none"
            transform={`translate(${badge.centerX - BADGE_WIDTH / 2}, ${badge.centerY - BADGE_HEIGHT / 2})`}
          >
            <rect
              width={BADGE_WIDTH}
              height={BADGE_HEIGHT}
              rx={BADGE_HEIGHT / 2}
              fill="#ffffff"
              stroke={badge.color}
              strokeWidth={2}
            />
            <text
              x={BADGE_WIDTH / 2}
              y={BADGE_HEIGHT / 2}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={11}
              fontWeight={600}
              fill="#191919"
            >
              {badge.name}
            </text>
          </g>
        ))}
      </svg>
      {hovered && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 max-w-xs -translate-x-1/2 -translate-y-full rounded-md border border-border bg-white px-3 py-2 text-xs shadow-md"
          style={{
            left: `${(hovered.px / PLOT_WIDTH) * 100}%`,
            top: `calc(${(hovered.py / PLOT_HEIGHT) * 100}% - 10px)`,
          }}
        >
          <p className="font-semibold">
            {hoveredEntry?.name ?? "論点になっていないまとまり"}
          </p>
          <p className="mt-1 text-muted-foreground">
            {hovered.text ??
              (clusterMap.opinionTextsHidden
                ? "（意見の文は表示しません）"
                : "（削除された意見）")}
          </p>
        </div>
      )}
    </div>
  );
};

export default QuestionClusterScatterPlot;
