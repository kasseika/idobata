# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## プロジェクト概要

idobata は民主主義における議論・合意形成を支援するオープンソースプラットフォームです。**いどばたビジョン**（意見収集・論点整理）モジュールで構成されています。

---

## コマンド

### 全ワークスペース一括実行（ルートから）

```bash
npm run lint        # Biome Lint（全ワークスペース）
npm run format      # Biome フォーマット（全ワークスペース）
npm run test        # Vitest テスト（全ワークスペース）
npm run typecheck   # TypeScript 型チェック（全ワークスペース）
npm run check       # lint + typecheck + test まとめて実行
npm run knip        # 未使用依存関係チェック
```

### 各ワークスペースの個別実行

各ワークスペースディレクトリに移動して実行するか、Makefile ショートカットを使用：

```bash
# 例：いどばたビジョン バックエンド
cd idea-discussion/backend && npm run test
cd idea-discussion/backend && npm run lint

# Makefile ショートカット（同等）
make idea-discussion-backend-test
make frontend-test
make admin-test
```

### 単一テストファイルの実行

```bash
cd <ワークスペースディレクトリ> && npx vitest run <テストファイルパス>
```

### 開発サーバー起動

```bash
# 全サービス起動（Docker Compose）
docker compose up
make containers-start  # 同等

# いどばたビジョンのみ
make idea-discussion-containers-start
```

---

## アーキテクチャ

### モノレポ構成

npm workspaces を使用。ルートの `package.json` が 3 つの npm ワークスペースを定義（`frontend`, `admin`, `idea-discussion/backend`）。`python-service` は npm ワークスペースではなく Docker Compose で管理される独立サービス：

```text
idobata/
├── frontend/              # いどばたビジョン ユーザー画面（React + Vite）
├── admin/                 # 管理画面（React + Vite）
├── idea-discussion/
│   └── backend/           # いどばたビジョン バックエンド（Express + MongoDB）
├── python-service/        # 埋め込み・クラスタリング（FastAPI + Chromadb）※npm workspace外
└── docker-compose.yml     # 全サービスのオーケストレーション
```

### データフロー

- **いどばたビジョン**: `frontend` → `idea-discussion/backend`（Express + MongoDB + Socket.IO）→ OpenAI API
- **管理**: `admin` → `idea-discussion/backend`（同一バックエンドを共有）
- **AI/ML**: `python-service`（FastAPI）が埋め込みベクトル生成・クラスタリングを担当、Chromadb でベクトル検索

### 各ワークスペースの技術スタック

| ワークスペース | フレームワーク | DB | 特記事項 |
|---|---|---|---|
| `frontend` | React 19 + Vite | - | Socket.IO クライアント |
| `admin` | React 19 + Vite | - | |
| `idea-discussion/backend` | Express 5 + TypeScript | MongoDB（Mongoose） | Socket.IO、JWT 認証 |

---

## コード規約

### Linting / Formatting

**Biome**（`biome.json`）がプロジェクト全体のルールを管理：
- インデント：スペース 2
- セミコロン：必須
- 行末：LF
- TypeScript の `as` 型アサーションは最小限に

### フロントエンドコンポーネント

- **shadcn/ui** コンポーネントを優先使用
- アイコンは **lucide-react** を使用

### 更新履歴（管理画面）

管理者や参加者から見える変更（新機能・改善・修正）を加える PR では、`admin/src/changelog.ts` の `changelogEntries` の先頭に、管理者に伝わる言葉で1件以上を追記する。依存パッケージの更新・テストの修正・内部処理だけの変更は書かない。日付・種別・並び順の決まりは `admin/src/changelog.test.ts` が検証する。

---

## Git ブランチワークフロー

**⚠️ CRITICAL: mainブランチへの直接コミット禁止。すべての作業はfeatureブランチで行い、Pull Requestを通じてマージすること。**

### ブランチ命名規則

- `feature/xxx` - 新機能の追加
- `fix/xxx` - バグ修正
- `docs/xxx` - ドキュメントのみの変更
- `refactor/xxx` - リファクタリング
- `test/xxx` - テストの追加・修正

### 作業手順

```bash
# 1. mainに移動して最新化
git switch main
git pull --ff-only origin main

# 2. 種別に応じたブランチを作成して切り替え
git checkout -b <type>/your-change-name
# 例: git checkout -b feature/add-login
#     git checkout -b fix/typo
#     git checkout -b docs/update-workflow

# 3. 作業・コミット
git add <modified-files>
git commit -m "種別: 変更内容の説明"

# 4. push
git push -u origin <type>/your-change-name

# 5. PRを作成
gh pr create
```

---

## 環境変数

- **Docker Compose 利用時**（推奨）: ルートの `.env.template` をコピーして `.env` を作成する。Docker Compose はルートの `.env` を読み込む。
- **各ワークスペースを単体起動する場合**: 各ワークスペースディレクトリに `.env` を配置するか、環境変数を直接渡す。

---

## 開発環境セットアップ

詳細は `docs/development-setup.md` を参照。Docker Compose を使用した環境構築が前提。
