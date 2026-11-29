---
type: document
title: "システム方式設計書"
description: "triplan の構成要素・配置・2つの動作モード・レイヤー構成と依存方向・認証方式・技術スタックを、実装から読み取って IPA のシステム方式設計の章立てでまとめた文書。"
tags: [ipa, 基本設計, システム方式, architecture]
status: draft
sources:
  - resource: "リポジトリ実装（ブランチ docs/ipa-techdocs-okf・コミット 557e48d 時点）"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱の IPA 準拠ドキュメントテンプレート「システム方式設計書」（章立ての雛形）"
  - resource: "IPA 共通フレーム2013（SLCP-JCF2013）"
    title: "システム方式設計プロセス"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:07:51Z }
---

## この文書の位置づけ

稼働中の実装からリバースエンジニアリングで起こしたシステム方式設計書である。
章立てはアプリ自身が持つ IPA 準拠テンプレート（`src/shared/data/document-template-master.ts` の「システム方式設計書」）に従う。
実装から読み取れなかった事項は末尾の「未確定事項」にまとめ、数値や方針は作っていない。

詳細は既存のリファレンスへ渡す。

| 知りたいこと | 参照先 |
| --- | --- |
| ディレクトリ構成・レイヤーの概観 | [アーキテクチャ](../architecture.md) |
| サーバーの内部構成 | [server/ の構成](../reference/architecture/server.md) |
| 2モードの永続化 | [データ永続化](../reference/project/persistence.md) |
| ロール・権限・監査証跡 | [認証・ガバナンス](../reference/project/features-auth-governance.md) |
| 外部連携・通知 | [外部連携](../reference/project/features-integration.md) |
| セルフホストの手順 | [セルフホスト](../guide/self-host.md) |

## システム概要

### システムの目的・位置づけ

年度単位で案件別・担当者別の月次リソース配分を管理する Web アプリケーション。
「人（体制）・モノ（機能・タスク・スケジュール）・金（予算）」を同じツール上で扱う。
タスクの実行管理は外部ツール（Backlog・Jira・Asana・GitHub）に任せ、本システムは CSV・Webhook・API で疎結合に連携する。
目的・コンセプトの詳細は [プロジェクト情報](../project.md) と [コンセプト](../guide/concept.md) を参照。

### 2つの動作モード

ビルド時の環境変数 `VITE_STORAGE_MODE` でデータの保存先を1つ選ぶ（`src/infrastructure/adapters/adapter-factory.ts`）。
値が `postgres` 以外（未設定・空文字を含む）はすべて local として扱う。

| 項目 | local モード（既定） | postgres モード |
| --- | --- | --- |
| 保存先 | ブラウザの localStorage（業務データは単一キー `resource-manager-data`、UI 状態は `resource-manager-app`） | PostgreSQL（API サーバー経由） |
| サーバー | 不要（静的配信だけで動く） | `server/`（Fastify）が必要 |
| 認証 | なし（単一ユーザー）。`RequireAuth` は何もせず子要素を描画する | メール＋パスワードでログイン。5ロールの権限制御 |
| 金額の表示制御 | `app-store.showFinancials` の表示トグル | ロールの `financials:read` 権限 |
| 使える画面 | マイワーク3画面とログインは対象外。管理画面の「管理者」グループはメニューに出ない | すべて |
| アダプタ | `LocalJsonAdapter` | `PostgresApiAdapter`（接続先は `VITE_API_BASE_URL`、既定 `http://localhost:3001`） |

postgres モードで接続に失敗しても local モードへは切り替えない（`adapter-factory.ts` のコメントに明記）。

### システム全体構成図

```mermaid
flowchart LR
  subgraph Browser["利用者のブラウザ"]
    SPA["SPA<br/>React 19 + Zustand"]
    LS[("localStorage<br/>local モードの保存先")]
    SPA --- LS
  end

  subgraph Server["postgres モードのサーバー側"]
    API["API サーバー<br/>Fastify 5 / Node.js 22"]
    DB[("PostgreSQL 16")]
    API --> DB
  end

  subgraph External["外部"]
    Tools["外部実行管理ツール<br/>Backlog / Jira / Asana / GitHub"]
    Chat["通知先<br/>Slack / Teams / Google Chat / Discord / Chatwork"]
    Client["公開 API v1 の利用者"]
  end

  SPA -- "/api/* JWT Bearer + リフレッシュ Cookie" --> API
  Tools -- "Webhook: POST /api/webhooks/tasks/:source" --> API
  API -- "API 起票・接続テスト" --> Tools
  API -- "イベント通知・日次ダイジェスト" --> Chat
  Client -- "/api/v1/* X-Api-Key" --> API
```

| 構成要素 | 実体 | 役割 |
| --- | --- | --- |
| SPA | `src/`（Vite でビルドした静的ファイル） | 画面・業務ロジック・local モードの永続化 |
| API サーバー | `server/src/`（`index.ts` → `app.ts` の `buildApp()`） | 業務データの CRUD、認証・認可、監査証跡、Webhook 受信、通知送信、公開 API v1 |
| データベース | PostgreSQL 16（Drizzle ORM、スキーマは `server/src/db/schema.ts`） | postgres モードの保存先 |
| 外部実行管理ツール | Backlog・Jira・Asana・GitHub（`server/src/external-tools/config.ts` の `EXTERNAL_TOOLS`） | タスクの起票先、完了イベントの送信元 |
| 通知先 | Slack・Teams・Google Chat・Discord・Chatwork（`server/src/notifications/message.ts`） | 月次締め・変更要求の承認／却下・日次ダイジェストの宛先 |

## ハードウェア構成

実装が定めているのはコンテナの構成までで、サーバーの台数・スペックは定義されていない（「未確定事項」参照）。

### 配置図（セルフホスト構成: `docker-compose.prod.yml`）

```mermaid
flowchart TB
  User["ブラウザ"]
  subgraph Host["Docker ホスト（compose プロジェクト triplan-prod）"]
    Web["web<br/>nginx 1.27-alpine<br/>公開ポート WEB_PORT 既定 8080 → 80"]
    Srv["server<br/>node 22-slim<br/>3001（ホストへ公開しない）"]
    Db[("db<br/>postgres 16-alpine<br/>ボリューム triplan-prod-db")]
  end
  User -- "HTTP" --> Web
  Web -- "/ は静的ファイル<br/>/api/ は proxy_pass" --> Srv
  Srv -- "DATABASE_URL" --> Db
```

| サービス | イメージの作り方 | 公開ポート | 起動順・再起動 |
| --- | --- | --- | --- |
| `web` | `docker/client.Dockerfile`（`VITE_STORAGE_MODE=postgres`・`VITE_API_BASE_URL=""` で `vite build` し nginx へ載せる） | `${WEB_PORT:-8080}:80` | `server` の後。`restart: unless-stopped` |
| `server` | `docker/server.Dockerfile`（`src/shared` と `server` をコピー。起動コマンドは `npm run db:migrate && npm run start`） | なし（compose 内ネットワークのみ） | `db` が healthy になってから。`restart: unless-stopped` |
| `db` | `postgres:16-alpine` | なし | ヘルスチェック `pg_isready`（5秒間隔・20回）。`restart: unless-stopped` |

- 環境変数は `deploy/prod.env`（雛形は `deploy/env.example`）から読む。`POSTGRES_PASSWORD` が未設定だと compose がエラーで止まる。
- 手順は [セルフホスト](../guide/self-host.md) を参照。

### 開発時の構成（`docker-compose.yml`）

| 要素 | 起動方法 | ポート |
| --- | --- | --- |
| PostgreSQL | `docker compose up -d`（サービス `postgres`、コンテナ名 `triplan-postgres`） | `5432:5432` |
| API サーバー | `npm --prefix server run dev`（`tsx watch`） | `PORT` 既定 3001 |
| クライアント | `npm run dev`（Vite） | 5173（`CORS_ORIGIN` の既定値 `http://localhost:5173` と対応） |

`npm run dev:postgres`（`scripts/dev-postgres.sh`）が上の3つとマイグレーション・管理者作成を1本で実行する。local モードは `npm run dev` だけで動く。

### コンテナイメージの公開

`.github/workflows/docker-publish.yml` が GitHub Release の公開（または手動実行）で2つのイメージを GitHub Container Registry へ公開する。

| イメージ | Dockerfile | タグ |
| --- | --- | --- |
| `ghcr.io/<owner>/triplan-web` | `docker/client.Dockerfile` | semver の `{{version}}`・`{{major}}.{{minor}}`、Release 起点のときは `latest` |
| `ghcr.io/<owner>/triplan-server` | `docker/server.Dockerfile` | 同上 |

## ソフトウェア構成

版は両 `package.json`（ルートと `server/`）の記載による。どちらも `engines` で Node.js 22 以上・npm 11 以上を要求する。

### クライアント（ルートの `package.json`）

| 分類 | ソフトウェア | 版 |
| --- | --- | --- |
| フレームワーク | react / react-dom | 19.3.1 |
| 言語・ビルド | typescript / vite / @vitejs/plugin-react | 5.9.3 / 7.3.8 / 5.1.2 |
| ルーティング | react-router-dom | 7.18.6 |
| 状態管理 | zustand / @tanstack/react-query | 5.1.0 / 5.108.1 |
| スタイル | tailwindcss（@tailwindcss/vite） | 4.3.5 |
| UI 部品 | Radix UI 各種 / cmdk / lucide-react | 個別版 / 1.1.1 / 1.77.0 |
| グリッド | ag-grid-community / ag-grid-react | 36.3.0 |
| ガント | @svar-ui/react-gantt | 2.8.3 |
| チャート | recharts | 2.15.4 |
| 入力検証 | zod / react-hook-form / @hookform/resolvers | 4.6.7 / 7.92.0 / 5.9.2 |
| その他 | react-dnd / react-joyride | 16.0.1 / 3.2.0 |
| テスト | vitest / @playwright/test / @axe-core/playwright / msw | 5.1.2 / 1.65.1 / 4.14.0 / 2.15.0 |
| 品質 | @biomejs/biome / dependency-cruiser / husky / lint-staged | 2.6.8 / 17.4.3 / 9.1.7 / 16.2.7 |

### サーバー（`server/package.json`）

| 分類 | ソフトウェア | 版 |
| --- | --- | --- |
| フレームワーク | fastify | 5.12.8 |
| プラグイン | @fastify/cors / @fastify/compress / @fastify/cookie | 11.4.3 / 9.3.0 / 11.1.5 |
| DB アクセス | drizzle-orm / pg / drizzle-kit | 0.45.4 / 8.23.1 / 0.31.11 |
| 認証 | argon2 / jose | 0.45.2 / 6.2.18 |
| 入力検証 | zod | 4.6.7 |
| 実行 | tsx（本番も `tsx src/index.ts` で起動する） | 4.23.15 |
| テスト | vitest / @testcontainers/postgresql | 5.1.2 / 12.2.2 |

### 実行基盤

| 要素 | 版 | 根拠 |
| --- | --- | --- |
| Node.js | 22（`node:22-slim`） | 両 Dockerfile |
| npm | 11 | 両 Dockerfile の `npm install -g npm@11` |
| nginx | 1.27（`nginx:1.27-alpine`） | `docker/client.Dockerfile` |
| PostgreSQL | 16（`postgres:16-alpine`） | 両 compose ファイル |

## ネットワーク構成

| 経路 | プロトコル・宛先 | 備考 |
| --- | --- | --- |
| ブラウザ → `web` | HTTP 80（ホスト側は `WEB_PORT`） | TLS の終端は実装に含まれない |
| `web` → `server` | `proxy_pass http://server:3001`（`/api/` のみ） | `X-Forwarded-For`・`X-Forwarded-Proto` を付与。`proxy_read_timeout 60s` |
| `server` → `db` | `DATABASE_URL`（`db:5432`） | `pg` の Pool で接続 |
| 外部ツール → `server` | `POST /api/webhooks/tasks/:source?secret=...` | URL シークレットで認証。`TASK_WEBHOOK_SECRET` 未設定なら全て 401 |
| `server` → 外部ツール | 各ツールの API（Asana は `https://app.asana.com/api/1.0`、GitHub は `https://api.github.com`、Backlog・Jira は接続設定の URL） | API 起票・接続テスト・Asana のタスク詳細取得 |
| `server` → 通知先 | 各チャットツールの Webhook／API | タイムアウト10秒。429・5xx のときだけ1回再送 |

- 本番構成は nginx が同一オリジンで `/api/` を中継するため、ブラウザから見て CORS が発生しない。
- 開発構成は別オリジン（5173 ⇄ 3001）になるので、サーバーが `CORS_ORIGIN` に対して `credentials: true` と `GET, HEAD, POST, PATCH, PUT, DELETE, OPTIONS` を許可する（`server/src/app.ts`）。
- nginx は実ファイルが無いパスを `index.html` へ返す（SPA のクライアントルーティング）。`/assets/` は1年の immutable キャッシュ。

## アプリケーションアーキテクチャ

### レイヤー構成と依存方向（クライアント）

`src/` は Feature-Sliced Design。ルールは `.dependency-cruiser.cjs` にあり、`npm run depcruise` で検査する。

```mermaid
flowchart TB
  App["main.tsx / App.tsx"]
  Features["features/*"]
  Stores["stores/"]
  Shared["shared/"]
  Infra["infrastructure/"]
  Lib["lib/"]
  App --> Features
  Features --> Stores
  Features --> Shared
  Features --> Infra
  Features --> Lib
```

図は `features` から見た許される向きだけを示す。禁止されている向きは次のとおり。

| ルール名 | 禁止する依存 | 重大度 |
| --- | --- | --- |
| `no-cross-feature-imports` | `features/A` → `features/B`（別フィーチャー） | warn |
| `no-shared-to-features` | `shared/` → `features/` | error |
| `no-infrastructure-to-features` | `infrastructure/` → `features/` | error |
| `no-stores-to-features` | `stores/` → `features/` | error |
| `no-lib-to-app-layers` | `lib/` → `features` / `shared` / `stores` / `infrastructure` | error |
| `no-circular` | 循環依存 | error |

`stores`・`shared`・`infrastructure` どうしの向きは、この設定ファイルでは制限されていない（循環だけが禁止）。

### レイヤー構成と依存方向（サーバー）

`server/.dependency-cruiser.cjs` のルールは2つ。

| ルール名 | 内容 |
| --- | --- |
| `server-no-access-to-src-non-shared` | `server/src` から参照してよいクライアント側のコードは `../src/shared/types` と `../src/shared/utils` だけ |
| `no-circular` | 循環依存の禁止 |

サーバーは `shared/types`（Zod スキーマ）と `shared/utils`（純関数の業務ロジック）を再利用する。このため `docker/server.Dockerfile` は `src/shared` もイメージへコピーし、ルートの本番依存もインストールする。
ディレクトリごとの役割は [server/ の構成](../reference/architecture/server.md) を参照。

### データアクセス

- 業務データのストアは `getDataAdapter()` 経由で保存する。モードによって `LocalJsonAdapter` か `PostgresApiAdapter` が選ばれる（[データ永続化](../reference/project/persistence.md)）。
- postgres モードの通信は `createAuthenticatedFetcher`（`src/infrastructure/adapters/authenticated-fetch.ts`）が担う。401 を受けたら1回だけトークンを更新して再試行する。

### 認証方式（postgres モード）

| 対象 | 方式 | 実装 |
| --- | --- | --- |
| 画面からの API 呼び出し | JWT のアクセストークン（HS256、有効期限は `JWT_ACCESS_TTL_MIN` 既定15分）を `Authorization: Bearer` で送る | `server/src/auth/jwt.ts`・`plugin.ts` |
| アクセストークンの更新 | リフレッシュトークン（ランダム値）を httpOnly・secure・SameSite=strict・path `/api/auth` の Cookie で保持。DB にはペッパーつき SHA-256 のハッシュだけを保存。更新のたびに旧トークンを失効させる（ローテーション）。有効期限は `JWT_REFRESH_TTL_DAYS` 既定30日 | `server/src/routes/auth.ts` |
| クライアント側の保持 | アクセストークンはメモリ上だけ（localStorage・sessionStorage へ保存しない） | `src/stores/auth-store.ts` |
| パスワード | argon2id でハッシュ化 | `server/src/auth/password.ts` |
| 公開 API v1 | API キー（`rpk_` + 32バイトの16進）を `X-Api-Key` で送る。DB には SHA-256 のハッシュだけを保存 | `server/src/auth/api-key.ts` |
| Webhook 受信 | URL のクエリ `secret` と `TASK_WEBHOOK_SECRET` の一致 | `server/src/routes/webhooks.ts` |
| SSO | 接続設定（Azure AD・Google Workspace）の保存・参照だけ。OIDC の認可コードフロー（`/authorize`・`/callback`）は未実装。`clientSecret` は AES-256-GCM で暗号化して保存 | `server/src/routes/sso-providers.ts`・`auth/crypto.ts` |

- 認可は5ロール（`admin ⊇ manager ⊇ editor ⊇ viewer ⊇ partner`）と8権限のマトリクス。サーバー側 `server/src/auth/rbac.ts` が実体で、クライアント側 `src/shared/types/auth.ts` は同じ定義を持つ。
- 自己登録のエンドポイントは無い。最初の管理者は CLI（`db:seed-admin`）で作る（[バッチ設計書](batch-design.md)）。
- ロール別にできることは [認証・ガバナンス](../reference/project/features-auth-governance.md) を参照。

### サーバーの API 構成

`buildApp()` が登録するルートのまとまり（`server/src/app.ts`）。

| まとまり | 主なパス | 認証 |
| --- | --- | --- |
| ヘルスチェック | `GET /api/health` | なし |
| 認証 | `/api/auth/login`・`/refresh`・`/logout` | 一部なし |
| 業務エンティティ | `server/src/routes/entities/*`（`crud-factory` で生成） | JWT＋権限 |
| 全社設定・ユーザー・SSO・API キー・通知・外部ツール接続・監査証跡 | `/api/appSettings`・`/api/users`・`/api/notificationChannels`・`/api/externalToolConnections`・`/api/auditLogs` ほか | JWT＋権限 |
| 丸ごとの入出力 | `GET /api/database/export`・`POST /api/database/import` | JWT＋admin |
| Webhook 受信 | `POST /api/webhooks/tasks/:source` | URL シークレット |
| API 起票 | `POST /api/taskCreation/execute` | JWT＋権限 |
| 公開 API v1 | `/api/v1/*`（仕様は `server/openapi/v1.yaml`） | API キー |

## 性能設計

実装に入っている性能上の手当てだけを挙げる。目標値は実装から読み取れない。

| 手当て | 内容 | 実装箇所 |
| --- | --- | --- |
| ルート単位の遅延ロード | 全ページを `React.lazy` で分割して読み込む | `src/App.tsx` |
| レスポンス圧縮 | 1KB 以上の応答を br／gzip／deflate で圧縮 | `server/src/app.ts`（`@fastify/compress`） |
| 静的配信の圧縮とキャッシュ | gzip（1KB 以上）、`/assets/` は immutable キャッシュ | `docker/nginx.conf` |
| 全件取得 | 一覧 API はページネーションせず全行を返し、クライアントが全件を保持する | `server/src/app.ts` のコメント、`crud-factory` |
| 監査証跡の取得件数 | 既定100件・最大500件で打ち切る | `server/src/routes/audit-logs.ts` |

local モードの規模の目安は [データ永続化](../reference/project/persistence.md) を参照。

## 可用性・障害設計

| 観点 | 実装されていること |
| --- | --- |
| プロセスの再起動 | compose の全サービスが `restart: unless-stopped` |
| 起動順 | `server` は `db` のヘルスチェック成功後に起動。起動時に毎回マイグレーションを適用する（適用済みはスキップ） |
| 設定不備 | 環境変数を Zod で検証し、不正ならサーバーを起動させない（`server/src/env.ts`） |
| DB 接続断 | 待機中の接続が切れたときの `error` を Pool で受け、プロセスを落とさない（`server/src/db/client.ts`） |
| 通知の失敗 | 例外を外へ投げず、業務処理の応答を失敗させない（`server/src/notifications/dispatch.ts`） |
| データ保全 | DB は名前付きボリューム（`triplan-prod-db`）。丸ごとの入出力 API（`/api/database/export`・`import`）がある。画面の JSON エクスポート／インポートは localStorage が対象で、postgres モードのサーバーのデータは扱わない |
| ログ | Fastify のロガー。本番は `info`。パスワード・トークン・Cookie・作業記録のメモをマスクする |
| 冗長化 | 定義なし（各サービス1コンテナ） |

バックアップの取得は自動化されていない。定期処理の有無は [バッチ設計書](batch-design.md) を参照。

## 未確定事項

- サーバーの台数・CPU・メモリ・ディスクなどのハードウェア要件（実装はコンテナ構成までしか定めていない）。
- TLS の終端方法と証明書の管理（nginx は 80 番で待ち受けるだけ。リフレッシュ Cookie は `secure: true` で発行される）。
- 性能目標（応答時間・同時利用者数・データ件数の上限）と、その測定結果。
- 可用性目標（稼働率・復旧時間・復旧時点）と、バックアップの取得頻度・保管先・復元手順の運用。
- 監視・アラートの方式（`GET /api/health` はあるが、それを呼ぶ仕組みは compose に定義されていない）。
- 本番環境が実際にどこで動いているか（`docker-compose.prod.yml` 以外の配置の有無）。
- SSO（Azure AD・Google Workspace）のログインフローの実装時期。
- `web`・`server` コンテナのログの保管先と保持期間。
