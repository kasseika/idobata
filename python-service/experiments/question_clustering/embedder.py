"""
手元の埋め込みモデルで、意見と論点の文を埋め込む

目的: 重要論点の生成方式を比べる実験（issue #277）で、参加者の意見を外部の API に送らずに埋め込む。
モデル: cl-nagoya/ruri-v3-310m（日本語の文埋め込み。初回はモデルを Hugging Face からダウンロードする）。
接頭辞: ruri-v3 は用途ごとに接頭辞を付ける前提で学習されている。
      - クラスタリング: 「トピック: 」
      - 論点（問い）と意見の近さ（共通の物差し）: 論点に「検索クエリ: 」、意見に「検索文書: 」
注意: sentence-transformers と torch は重いので、本番の requirements には入れず requirements-experiment.txt に置く。
"""

import numpy as np

MODEL_NAME = "cl-nagoya/ruri-v3-310m"

CLUSTERING_PREFIX = "トピック: "
QUERY_PREFIX = "検索クエリ: "
DOCUMENT_PREFIX = "検索文書: "


class LocalEmbedder:
    """sentence-transformers のモデルを1度だけ読み込み、接頭辞を付けて埋め込む"""

    def __init__(self, model_name: str = MODEL_NAME):
        # 読み込みに時間がかかるため、実際に埋め込むときまで import しない
        from sentence_transformers import SentenceTransformer

        self._model = SentenceTransformer(model_name)

    def encode(self, texts: list[str], prefix: str) -> np.ndarray:
        """各文の先頭に prefix を付けて埋め込み、長さ1に正規化したベクトルを返す"""
        return self._model.encode(
            [prefix + text for text in texts],
            normalize_embeddings=True,
            show_progress_bar=False,
        )
