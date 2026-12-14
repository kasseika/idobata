"""
意見の埋め込みをクラスタに分ける3つの方式

目的: 重要論点の生成方式を比べる実験（issue #277）で、次の3方式を同じ入力で試せるようにする。
  - A. 広聴AI方式（cluster_kouchou）: UMAP（2次元）→ KMeans → 重心を Ward 法で統合
       広聴AI（digitaldemocracy2030/kouchou-ai）の階層クラスタリングの手順を参考に独自に実装した（コードは流用していない）
  - B. 埋め込みに直接 Ward 法（cluster_ward）: 乱数を使わないので、実行ごとに結果が変わらない
  - C. HDBSCAN（cluster_hdbscan）: UMAP（5次元）→ HDBSCAN。個数を自動で決め、どこにも入らない意見を -1 にする
戻り値: どの方式も、意見の並びと同じ順のクラスタ番号（numpy 配列）を返す。
注意: 埋め込みはコサイン類似度で比べる前提なので、各方式の入口で長さ1に正規化する。
"""

import numpy as np
from scipy.cluster.hierarchy import fcluster, linkage
from sklearn.cluster import HDBSCAN, AgglomerativeClustering, KMeans
from umap import UMAP

# 推奨クラスタ数の下限・上限（広聴AIの推奨式と同じ）
MIN_RECOMMENDED_CLUSTERS = 2
MAX_RECOMMENDED_CLUSTERS = 10

# 方式 A で KMeans にかける細かいクラスタの数の上限。
# 広聴AIの2段目（1段目の2乗）にならい、細かく分けた重心を Ward 法で目的の個数へ統合する
MAX_FINE_CLUSTERS = 1000

# UMAP の近傍数の既定値（umap-learn の既定と同じ）
DEFAULT_UMAP_NEIGHBORS = 15

# 方式 C で UMAP が落とす次元の数（HDBSCAN は2次元より少し高い次元のほうが密度を捉えやすい）
HDBSCAN_UMAP_DIMENSIONS = 5


def recommended_cluster_count(n: int) -> int:
    """意見の件数 n から、推奨するクラスタの個数 max(2, min(10, round(n^(1/3)))) を返す"""
    return max(
        MIN_RECOMMENDED_CLUSTERS, min(MAX_RECOMMENDED_CLUSTERS, round(n ** (1 / 3)))
    )


def _normalize(embeddings: np.ndarray) -> np.ndarray:
    """各ベクトルを長さ1にする（ユークリッド距離がコサイン距離と同じ順序になる）"""
    return embeddings / np.linalg.norm(embeddings, axis=1, keepdims=True)


def _umap(embeddings: np.ndarray, dimensions: int, seed: int) -> np.ndarray:
    """件数が少ないときは近傍数を件数未満に下げて、UMAP で次元を落とす"""
    n = len(embeddings)
    neighbors = DEFAULT_UMAP_NEIGHBORS if n > DEFAULT_UMAP_NEIGHBORS else max(2, n - 1)
    reducer = UMAP(
        n_components=dimensions,
        n_neighbors=neighbors,
        metric="cosine",
        random_state=seed,
        # random_state を指定したときに並列化されず、結果が再現できるようにする
        n_jobs=1,
        # 広聴AIと同じ従来（umap-learn 0.5 系）の手順に固定する。将来の既定の変更で結果が変わらないようにする
        compatibility_layout=True,
    )
    return reducer.fit_transform(embeddings)


def cluster_kouchou(embeddings: np.ndarray, n_clusters: int, seed: int) -> np.ndarray:
    """
    方式 A: UMAP（2次元）→ KMeans で細かく分け、その重心を Ward 法で n_clusters 個に統合する。

    細かいクラスタの数は n_clusters の2乗（件数と上限を超えない）とする。
    """
    coords = _umap(_normalize(embeddings), dimensions=2, seed=seed)
    fine = max(
        n_clusters, min(MAX_FINE_CLUSTERS, len(embeddings), n_clusters * n_clusters)
    )
    kmeans = KMeans(n_clusters=fine, random_state=seed, n_init="auto").fit(coords)
    if fine == n_clusters:
        return kmeans.labels_
    # 細かいクラスタの重心が、統合後のどのクラスタに入るか（fcluster は1から数える）
    center_to_cluster = fcluster(
        linkage(kmeans.cluster_centers_, method="ward"),
        t=n_clusters,
        criterion="maxclust",
    )
    return center_to_cluster[kmeans.labels_] - 1


def cluster_ward(embeddings: np.ndarray, n_clusters: int) -> np.ndarray:
    """方式 B: 正規化した埋め込みに、そのまま Ward 法の凝集型クラスタリングをかける"""
    return AgglomerativeClustering(n_clusters=n_clusters, linkage="ward").fit_predict(
        _normalize(embeddings)
    )


def cluster_hdbscan(
    embeddings: np.ndarray, seed: int, min_cluster_size: int
) -> np.ndarray:
    """
    方式 C: UMAP（5次元）→ HDBSCAN。どのクラスタにも入らない意見は -1 になる。

    min_cluster_size は、論点にする最小の意見の件数の目安として呼び出し側が決める。
    """
    coords = _umap(
        _normalize(embeddings), dimensions=HDBSCAN_UMAP_DIMENSIONS, seed=seed
    )
    return HDBSCAN(min_cluster_size=min_cluster_size).fit_predict(coords)
