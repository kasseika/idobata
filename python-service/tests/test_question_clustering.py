"""
重要論点のためのクラスタリング（app/question_clustering.py と POST /api/questions/cluster）のテスト

目的: 課題の文をクラスタに分ける処理が、はっきり分かれた話題を正しく分けること、
      種を固定すれば結果が変わらないこと、各クラスタの意見を重心に近い順に返すこと、
      件数が少なすぎるときは 400 を返すことを確かめる（issue #277）。
      散布図のために、クラスタ分けに使った2次元の座標を意見ごとに返すことも確かめる（issue #301）。
前提: 埋め込みは外部 API を呼ばず、3つの塊からなる架空の点に差し替える。
"""

from unittest.mock import AsyncMock, patch

import numpy as np
import pytest
from fastapi.testclient import TestClient
from sklearn.metrics import adjusted_rand_score

from app.question_clustering import (
    MIN_ITEMS_FOR_CLUSTERING,
    cluster_for_questions,
    recommended_cluster_count,
)

TOPICS = ["バスの本数", "運賃", "乗り継ぎ"]


def build_blobs(per_blob: int = 20, dim: int = 16) -> tuple[np.ndarray, np.ndarray]:
    """3つの離れた塊からなる点と、正解のラベルを返す"""
    rng = np.random.default_rng(0)
    centers = np.eye(3, dim) * 10
    points = np.vstack(
        [center + rng.normal(scale=0.3, size=(per_blob, dim)) for center in centers]
    )
    return points, np.repeat(np.arange(3), per_blob)


def labels_from(groups: list[list[int]], n: int) -> np.ndarray:
    """クラスタごとの番号の並びを、意見ごとのラベルに直す"""
    labels = np.full(n, -1)
    for label, indices in enumerate(groups):
        labels[indices] = label
    return labels


class TestRecommendedClusterCount:
    def test_cube_root_clamped_between_2_and_10(self):
        """件数の3乗根を2から10の範囲に収める"""
        assert recommended_cluster_count(4) == 2
        assert recommended_cluster_count(81) == 4
        assert recommended_cluster_count(100000) == 10


class TestClusterForQuestions:
    def test_separates_clear_blobs(self):
        """はっきり分かれた3つの話題を、3つのクラスタに分ける（件数 60 の推奨数は 4 なので個数を指定する）"""
        points, truth = build_blobs()

        groups = cluster_for_questions(points, n_clusters=3, seed=0).groups

        assert len(groups) == 3
        assert adjusted_rand_score(truth, labels_from(groups, len(points))) == 1.0

    def test_every_item_belongs_to_exactly_one_cluster(self):
        """どの意見も、ちょうど1つのクラスタに入る"""
        points, _ = build_blobs()

        groups = cluster_for_questions(points, n_clusters=4, seed=0).groups

        assert sorted(i for group in groups for i in group) == list(range(len(points)))

    def test_same_seed_gives_same_result(self):
        """同じ種なら同じ結果になる"""
        points, _ = build_blobs()

        assert cluster_for_questions(
            points, n_clusters=3, seed=7
        ) == cluster_for_questions(points, n_clusters=3, seed=7)

    def test_members_are_ordered_by_closeness_to_centroid(self):
        """クラスタの意見は、重心にコサイン類似度で近い順に並ぶ"""
        points, _ = build_blobs()
        # 最初の塊の1件を、塊の外側へずらす（重心から最も遠くなる）
        points[0] = points[0] + np.eye(1, 16, 5)[0] * 6

        groups = cluster_for_questions(points, n_clusters=3, seed=0).groups

        first_topic = next(group for group in groups if 1 in group)
        assert first_topic[-1] == 0

    def test_returns_2d_coordinates_for_every_item(self):
        """散布図のために、意見ごとの2次元の座標（有限の数）を入力と同じ順で返す"""
        points, _ = build_blobs()

        result = cluster_for_questions(points, n_clusters=3, seed=0)

        assert len(result.coordinates) == len(points)
        assert all(
            len(xy) == 2 and all(np.isfinite(v) for v in xy)
            for xy in result.coordinates
        )

    def test_items_of_same_cluster_are_placed_close_together(self):
        """座標はクラスタ分けに使ったものなので、どの意見も、自分のクラスタの中心に最も近い"""
        points, _ = build_blobs()

        result = cluster_for_questions(points, n_clusters=3, seed=0)

        coords = np.array(result.coordinates)
        centers = [coords[group].mean(axis=0) for group in result.groups]
        for label, group in enumerate(result.groups):
            for i in group:
                distances = [np.linalg.norm(coords[i] - c) for c in centers]
                assert int(np.argmin(distances)) == label


@pytest.fixture
def client():
    """ChromaDB と OpenAI クライアントを差し替えて app.main を読み込み、テスト用クライアントを返す"""
    import sys

    if "app.main" in sys.modules:
        del sys.modules["app.main"]
    with patch("chromadb.PersistentClient"), patch("openai.OpenAI"):
        from app import main

        yield main, TestClient(main.app)
    if "app.main" in sys.modules:
        del sys.modules["app.main"]


class TestClusterQuestionsEndpoint:
    def test_returns_clusters_of_item_ids(self, client):
        """課題の文を埋め込み、クラスタごとの ID の並びと、使った個数・種を返す"""
        main, http = client
        points, _ = build_blobs(per_blob=10)
        items = [
            {"id": f"problem-{i}", "text": f"{TOPICS[i // 10]}についての課題{i}"}
            for i in range(30)
        ]
        fake_embed = AsyncMock(return_value=points.tolist())

        with patch.object(main, "generate_embeddings", fake_embed):
            response = http.post(
                "/api/questions/cluster",
                json={
                    "items": items,
                    "model": "openai/text-embedding-3-small",
                    "seed": 0,
                },
                headers={"X-OpenRouter-API-Key": "sk-or-test-key"},
            )

        assert response.status_code == 200
        body = response.json()
        # 件数 30 の推奨数は round(30^(1/3)) = 3
        assert body["nClusters"] == 3
        assert body["seed"] == 0
        member_sets = sorted(sorted(c["memberIds"]) for c in body["clusters"])
        # 散布図のための座標を、入力と同じ順で意見ごとに返す（issue #301）
        assert [point["id"] for point in body["coordinates"]] == [
            item["id"] for item in items
        ]
        assert all(
            isinstance(point["x"], float) and isinstance(point["y"], float)
            for point in body["coordinates"]
        )
        assert member_sets == sorted(
            sorted(f"problem-{i}" for i in range(t * 10, t * 10 + 10)) for t in range(3)
        )
        # 埋め込みには、受け取った文・モデル・ヘッダーのキーをそのまま渡す
        fake_embed.assert_awaited_once_with(
            [item["text"] for item in items],
            model="openai/text-embedding-3-small",
            api_key="sk-or-test-key",
        )

    def test_rejects_too_few_items(self, client):
        """件数が少なすぎるときは、埋め込みを呼ばずに 400 を返す"""
        main, http = client
        items = [
            {"id": f"problem-{i}", "text": "バスの本数が少ない"}
            for i in range(MIN_ITEMS_FOR_CLUSTERING - 1)
        ]
        fake_embed = AsyncMock()

        with patch.object(main, "generate_embeddings", fake_embed):
            response = http.post(
                "/api/questions/cluster", json={"items": items, "seed": 0}
            )

        assert response.status_code == 400
        fake_embed.assert_not_awaited()

    def test_accepts_enough_items(self, client):
        """件数が下限ちょうどなら受け付ける（400 の判定が下限を正しく使っていることを示す）"""
        main, http = client
        points, _ = build_blobs(per_blob=2)
        items = [
            {"id": f"problem-{i}", "text": "バスの本数が少ない"}
            for i in range(MIN_ITEMS_FOR_CLUSTERING)
        ]
        fake_embed = AsyncMock(return_value=points[:MIN_ITEMS_FOR_CLUSTERING].tolist())

        with patch.object(main, "generate_embeddings", fake_embed):
            response = http.post(
                "/api/questions/cluster", json={"items": items, "seed": 0}
            )

        assert response.status_code == 200
