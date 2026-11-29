---
type: document
title: "運用設計書"
description: "起動と停止、環境変数、監視とログ、バックアップと復旧、更新とリリース、ユーザーと権限の運用、監査証跡の保持、定例作業、障害時の切り分けを実装から整理した運用設計。"
tags: [ipa, 運用設計, operations]
status: draft
sources:
  - resource: "リポジトリ実装（ブランチ docs/ipa-techdocs-okf・コミット 557e48d 時点）: scripts/dev-postgres.sh・docker-compose*.yml・docker/・deploy/env.example・server/env.example・server/src/env.ts・server/src/index.ts・server/src/app.ts・.github/workflows/"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱の IPA 準拠テンプレート「運用設計書」（章立ての雛形）"
  - resource: "IPA 共通フレーム2013（SLCP-JCF2013）"
    title: "IPA 共通フレーム2013（SLCP-JCF2013） 運用プロセス"
  - resource: "IPA 非機能要求グレード2018"
    title: "IPA 非機能要求グレード2018 運用・保守性項目"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:07:43Z }
---

## 運用の前提・目標

既に動いている実装からリバースエンジニアリングで起こした運用設計。手順の本文は
[セルフホスト手順](../guide/self-host.md) と [管理者ガイド](../guide/admin.md) にあり、本書は書き写さず、
運用の全体像と実装上の根拠を示す。

| 項目 | 内容 |
| --- | --- |
| 動作モード | local（サーバー不要・認証なし・ブラウザの localStorage に保存）と postgres（API サーバー＋PostgreSQL）。**サーバー運用の対象は postgres モード** |
| 本番構成 | `docker-compose.prod.yml` の3コンテナ: `web`（nginx＋クライアント）・`server`（API）・`db`（PostgreSQL 16）。ブラウザは `web` だけに接続し、`/api/*` は nginx が `server:3001` へ中継する |
| 通信 | 同梱構成は HTTP（社内ネットワーク・VPN 内を想定）。外部公開時は手前に HTTPS 終端を置く（[セルフホスト手順](../guide/self-host.md)） |
| 稼働率・RTO・RPO・運用時間帯 | **未定義** |
| 運用体制・連絡先 | **未定義** |

```mermaid
flowchart LR
  B[ブラウザ] -->|HTTP WEB_PORT| W[web: nginx]
  W -->|/api/ を中継| S[server: Fastify :3001]
  S --> D[(db: PostgreSQL 16)]
  S -.任意.-> X[外部ツール・チャット通知]
```

## 日常運用手順

### 起動と停止

| 環境 | 起動 | 停止 | 備考 |
| --- | --- | --- | --- |
| 開発（postgres モード） | `npm run dev:postgres`（＝`scripts/dev-postgres.sh`） | Ctrl+C（API とクライアントを止める。DB コンテナは残る。止めるなら `docker compose down`） | DB 起動→`server/.env` 作成（無いときだけ `server/env.example` から）→依存インストール→`db:migrate`→admin 作成→API とクライアント起動。各段は冪等 |
| 開発（オプション） | `--reset-admin`（admin のパスワード再設定）／`--reset-db`（DB のコンテナとボリュームを削除して作り直す） | — | `ADMIN_EMAIL`・`ADMIN_NAME`・`ADMIN_PASSWORD`・`API_PORT`・`CLIENT_PORT` で上書きできる |
| 本番 | `docker compose --env-file deploy/prod.env -f docker-compose.prod.yml up -d --build` | 同 `down`（データ保持）／`down -v`（データごと削除） | 手順は [セルフホスト手順](../guide/self-host.md) |
| E2E 用 DB | `playwright.postgres.config.ts` の globalSetup／Teardown が `docker-compose.e2e.yml` を起動・破棄 | 自動 | tmpfs の使い捨て。ポート 55432 |

起動時の挙動（本番）:

- `db` はヘルスチェック（`pg_isready`）が通るまで `server` の起動を待たせる。`web` は `server` の起動だけを待つ。
- `server` の起動コマンドは `npm run db:migrate && npm run start`。マイグレーションは適用済みを飛ばす。
- 環境変数の検証に失敗すると `server` は内容を表示して終了する（`server/src/env.ts`）。3コンテナとも `restart: unless-stopped`。
- 起動後、日次ダイジェストのスケジューラ（`NOTIFY_DIGEST_TIME` 設定時のみ）と、日次の作業記録を月次実績へ反映するスケジューラ（60秒ごと。停止中に過ぎた日付の分は起動時に追いつく）が動く（`server/src/index.ts`・`server/src/daily-records/scheduler.ts`）。

### 環境変数

名前と意味のみ。値は `deploy/prod.env`（本番）・`server/.env`（開発）に置き、git では管理しない。

| 変数 | 必須 | 意味 | 読み取り箇所 |
| --- | :-: | --- | --- |
| `NODE_ENV` | | `development`／`test`／`production`。ログレベルを決める（本番は `info`） | `server/src/env.ts` |
| `PORT` | | API の待受ポート（既定 3001） | 同上 |
| `DATABASE_URL` | ○ | PostgreSQL の接続文字列。本番 compose は `POSTGRES_PASSWORD` から組み立てる | 同上 |
| `JWT_ACCESS_SECRET` | ○ | アクセストークンの署名鍵（16文字以上） | 同上 |
| `JWT_REFRESH_PEPPER` | ○ | リフレッシュトークンのハッシュに混ぜる秘密値（16文字以上） | 同上 |
| `JWT_ACCESS_TTL_MIN` | | アクセストークンの有効期限（分。既定15） | 同上 |
| `JWT_REFRESH_TTL_DAYS` | | リフレッシュトークンの有効期限（日。既定30） | 同上 |
| `CORS_ORIGIN` | | 許可するオリジン（クライアントの URL） | 同上 |
| `SSO_ENCRYPTION_KEY` | ○ | DB に保存する秘密値（SSO の clientSecret、外部ツールの API トークン、通知の Webhook URL 等）の暗号化鍵（64桁の16進数） | 同上 |
| `TASK_WEBHOOK_SECRET` | | 外部完了同期 Webhook の認証シークレット。未設定なら受信は全て 401 | 同上 |
| `ASANA_ACCESS_TOKEN` | | Asana の Webhook 受信後に詳細を取りに行くトークン。未設定なら asana ソースは無効 | 同上 |
| `TASK_WEBHOOK_BACKLOG_DONE_STATUSES` | | Backlog で「完了」とみなす状態名（カンマ区切り） | 同上 |
| `NOTIFY_DIGEST_TIME` | | 日次ダイジェストの送信時刻（`HH:MM`、サーバーのローカル時刻）。未設定ならスケジューラ無効 | 同上 |
| `APP_TIME_ZONE` | | 業務タイムゾーン（IANA 名。既定 `Asia/Tokyo`）。作業記録の「今日」と日付の変わり目を決める | 同上 |
| `POSTGRES_PASSWORD` | ○（本番） | `db` コンテナのパスワード。未設定だと compose がエラーで止まる | `docker-compose.prod.yml` |
| `WEB_PORT` | | `web` の公開ポート（既定 8080） | 同上 |
| `VITE_STORAGE_MODE` | | クライアントの動作モード（`local`｜`postgres`）。**ビルド時**に決まる。本番イメージは `postgres` 固定 | `docker/client.Dockerfile` |
| `VITE_API_BASE_URL` | | クライアントから見た API の基底 URL。本番イメージは空文字（同一オリジンの `/api/...`） | 同上 |

### 更新とリリース

| 段階 | 仕組み | 根拠 |
| --- | --- | --- |
| 版の決定 | `main` への push で release-please がリリース PR（版の更新・CHANGELOG）を作り、その PR のマージでタグと GitHub Release ができる。Conventional Commits が前提 | `.github/workflows/release-please.yml`・`release-please-config.json` |
| イメージの公開 | GitHub Release の公開（または手動起動）で `triplan-web`・`triplan-server` を GitHub Container Registry へ公開。タグは `{version}`・`{major}.{minor}`、リリース時は `latest` も | `.github/workflows/docker-publish.yml` |
| 本番への適用 | `git pull` して `up -d --build`（ローカルビルド）。マイグレーションは `server` 起動時に自動適用 | [セルフホスト手順](../guide/self-host.md) |

`docker-compose.prod.yml` は `build:` 指定で、公開イメージ（ghcr.io）を `image:` で参照していない。
公開イメージを使った更新手順は文書・設定のどちらにも無い（「未確定事項」参照）。

### 定例作業

| 作業 | 頻度 | 実行者（権限） | 手順 |
| --- | --- | --- | --- |
| 月次実績の確定・月次締め | 月次 | `governance:approve`（admin・manager） | [月次実績と締め](../guide/actuals.md)。締め済み月は計画・実績とも変更不可。解除には理由が要る |
| 年度の切替 | 年次 | 表示年度の設定は `SystemSettingsPage`・初期設定ウィザードから（`app-store` の `fiscalYear`） | 年度切替時に必要な作業の一覧は未整理（「未確定事項」参照） |
| DB のバックアップ | **頻度は未定義** | サーバー管理者 | `pg_dump`（下記） |
| 監査証跡のパージ | **頻度は未定義** | admin | 管理画面 `/admin/audit-logs`（下記） |
| 依存の更新の取り込み | 週次で Dependabot が PR を作る | 開発者 | CI が緑の PR だけをマージする（[開発パターン集](../development-patterns.md)） |
| ユーザーの棚卸し | **頻度は未定義** | admin | 管理画面 `/admin/users` |

## 監視設計

| 対象 | 実装にあるもの | 無いもの |
| --- | --- | --- |
| API の死活 | `GET /api/health`（認証不要。`{ status: 'ok', timestamp }` を返す。DB への接続は確かめない） | DB を含む詳細なヘルスチェック |
| DB の死活 | compose のヘルスチェック（`pg_isready`） | — |
| コンテナ | `restart: unless-stopped`。`server`・`web` に compose のヘルスチェック定義は無い | `server`・`web` のヘルスチェック |
| メトリクス | — | メトリクスのエンドポイント、APM、外部監視との連携 |
| 業務アラート | ダッシュボードのアラートセンター、チャットツールへの通知・日次ダイジェスト（任意設定。[外部ツール連携](../guide/integration.md)） | システム障害の通知（通知機能が扱うのは業務イベント） |
| 監視項目・しきい値・通報先 | — | **未定義** |

## バックアップ・リストア設計

| 項目 | 内容 |
| --- | --- |
| 正のバックアップ | `pg_dump`（プレーン SQL）。ユーザー・監査ログ・作業記録のメモを含む唯一の手段。コマンドは [セルフホスト手順](../guide/self-host.md) |
| リストア | 空の DB に `psql` で流し込む（同上） |
| 補助 | JSON の export／import（業務データのみ。メモ・ユーザー・監査ログを含まない。import は全置換）。詳細は [データ移行計画書](data-migration-plan.md) |
| local モード | 管理画面「データ管理」の JSON エクスポートとスナップショット（最大20件・ブラウザ内）。[管理者ガイド](../guide/admin.md) |
| データの置き場所 | `db` コンテナの名前付きボリューム `triplan-prod-db`（開発は `triplan-postgres-data`） |
| 自動バックアップ | **未整備**（定期実行の仕組みはリポジトリに無い） |
| 取得頻度・保管期間・保管場所・復旧訓練 | **未定義** |
| 鍵のバックアップ | `SSO_ENCRYPTION_KEY` を失うと、DB 内の暗号化済みの値（外部ツールのトークン等）は復号できない（`server/src/auth/crypto.ts`）。`deploy/prod.env` の保管方法は未定義 |

## 障害対応設計

切り分けの入口。症状別の表は [セルフホスト手順](../guide/self-host.md) の「トラブルシュート」を参照。

| 症状 | 確かめること | 根拠 |
| --- | --- | --- |
| `server` が再起動を繰り返す | `docker compose ... logs server`。環境変数の検証エラー、またはマイグレーションの失敗（起動コマンドが `db:migrate && start` のため、失敗すると起動しない） | `server/src/env.ts`・`docker/server.Dockerfile` |
| 画面は出るが API がエラー | `/api/health` の応答、`server` のログ | `server/src/routes/health.ts` |
| 参照・作成はできるが更新・削除だけ失敗する | `CORS_ORIGIN` が実際の公開オリジンと一致しているか（別オリジン構成のとき） | `server/src/app.ts` のコメント |
| ログインできるがすぐ切れる・再ログインを求められる | リフレッシュ Cookie は `secure` 付き。HTTPS 終端の有無とブラウザの扱いを確かめる | `server/src/routes/auth.ts` |
| 保存時に「他の人が更新」系のエラー（412） | 楽観ロックの不一致。再読込して再操作 | `server/src/routes/crud-factory.ts` |
| 月次実績・アサインが編集できない | その月が締め済みでないか | [月次実績と締め](../guide/actuals.md) |
| DB 再起動後の一時的なエラー | 待機中の接続の切断は記録だけして継続し、次の問い合わせで張り直す | `server/src/db/client.ts` |
| admin のパスワードが分からない | `db:seed-admin` に `--reset-password` を付けて再設定（開発は `--reset-admin`） | `server/src/scripts/create-admin.ts` |
| 外部ツール連携が動かない | `npm --prefix server run verify:external-tool`、[外部ツールの設定](../guide/external-tools-setup.md) | `server/src/scripts/verify-external-tool.ts` |

障害の重大度区分・エスカレーション・復旧目標は**未定義**。

## セキュリティ運用

| 項目 | 運用 | 根拠 |
| --- | --- | --- |
| 最初の admin | CLI（`db:seed-admin`）で作る。自己登録の経路は無い | `server/src/scripts/create-admin.ts` |
| ユーザーの追加・ロール変更・無効化 | 管理画面 `/admin/users`（admin 限定）。自分自身の降格・無効化はできない | `server/src/routes/users.ts`・[管理者ガイド](../guide/admin.md) |
| ロール変更・無効化の反映 | 発行済みのアクセストークンは期限（既定15分）まで有効。次のリフレッシュから反映される | `server/src/auth/plugin.ts`・`server/src/routes/auth.ts` |
| 権限 | 5ロール・8権限。表は [管理者ガイド](../guide/admin.md)、仕様は [ロール・権限設計](../reference/project/features-auth-governance.md) | `server/src/auth/rbac.ts` |
| API キー | 管理画面 `/admin/api-keys` で発行・無効化・削除。平文は発行時に一度だけ表示 | `server/src/routes/api-keys.ts` |
| 外部ツール・通知の秘密値 | 管理画面で登録。暗号化して保存し、画面へは返さない | `server/src/routes/external-tools.ts`・`notifications.ts` |
| 依存の脆弱性 | 週次と PR 時に `npm audit`（high 以上で失敗）、CodeQL、Dependabot | `.github/workflows/`・`SECURITY.md` |
| 脆弱性の報告 | GitHub の Private Vulnerability Reporting | `SECURITY.md` |
| 秘密値のローテーション | **手順は未定義**。`JWT_ACCESS_SECRET` を替えると発行済みアクセストークンが、`JWT_REFRESH_PEPPER` を替えると既存のリフレッシュトークンが無効になる。`SSO_ENCRYPTION_KEY` を替えると既存の暗号化済みの値が復号できなくなる（再暗号化の仕組みは実装に無い） | `server/src/auth/jwt.ts`・`crypto.ts` |

検査の計画は [セキュリティテスト計画書](security-test-plan.md) を参照。

## ログ管理

| ログ | 出力先 | 内容 | 保持 |
| --- | --- | --- | --- |
| API サーバーのログ | 標準出力（Fastify のロガー。本番 `info`・それ以外 `debug`） | リクエスト／レスポンス、起動、スケジューラの実行結果。`password`・`apiToken`・`note`・`authorization`・`cookie` は伏せる | コンテナのログ設定に従う。**ローテーション・集約は未整備** |
| nginx のログ | コンテナの標準出力（イメージの既定） | アクセス・エラー | 同上 |
| 監査証跡 | DB（`auditLogs`）。業務操作と同一トランザクションで追記 | 誰が・どのエンティティを・作成／更新／削除したかと差分（金額を含む）。参照は admin 限定 | 削除は保持日数 365／180／90 の一括パージのみ。パージも記録される。**自動パージは無く、保持期間の方針は未定義** |
| 通知の送信ログ | DB（`notificationLogs`）。管理画面の通知設定から参照 | チャット通知の送信結果 | 未定義 |
| 外部完了同期のログ | DB（追記専用の同期ログ） | Webhook・CSV での完了同期の結果 | 未定義 |
| 月次締めイベント | DB（追記専用。更新 API なし） | 締め・解除と理由、実行者 | 未定義 |

監査証跡の閲覧と保持管理は管理画面 `/admin/audit-logs`（postgres モードのみ）。仕様は
[ロール・権限設計と監査証跡](../reference/project/features-auth-governance.md) を参照。

## キャパシティ管理

| 対象 | 実装から分かること | 管理方法 |
| --- | --- | --- |
| local モード | localStorage の上限（一般に5MB 前後）が実用規模の上限。目安は [データ永続化と規模の制約](../reference/project/persistence.md) | 超える前に postgres モードへ移行する（[データ移行計画書](data-migration-plan.md)） |
| 一覧 API | 全件を返す設計。応答は圧縮される | 規模の上限は未定義（[性能・負荷テスト計画書](performance-test-plan.md)） |
| 監査証跡 | 単調に増える | 件数と最古の記録日時を管理画面で確認し、パージする。しきい値は未定義 |
| DB のディスク | 名前付きボリューム | 監視・拡張の手順は未定義 |
| DB の接続数 | `pg` の `Pool` を既定値で使用 | 未定義 |
| サーバーの CPU・メモリ | compose に上限・予約の指定なし | 未定義 |

## 未確定事項

- 稼働率・運用時間帯・RTO・RPO、運用体制、連絡先、エスカレーション経路。
- バックアップの頻度・保管場所・世代数・復旧訓練。自動化の方法。
- 監視の方式（外部監視・ログ集約・メトリクス）と監視項目・しきい値・通報先。
- 監査証跡・各種ログの保持期間の方針。
- 秘密値（`deploy/prod.env`）の保管方法とローテーション手順。
- 本番の更新を、ローカルビルド（現行の文書）と公開イメージ（ghcr.io）のどちらで行うか。後者の compose 定義は無い。
- 年度切替時に必要な作業の一覧。本書では `fiscalYear` を設定する画面があることだけを確認し、切替時の業務手順（予算・人員計画・締めとの関係）は調べていない。
- 冗長構成・複数台構成の要否。作業記録の反映は advisory lock で複数プロセスに対応するとコメントにあるが、日次ダイジェストのスケジューラを含めた複数台での動作は確認していない。
- HTTPS 終端を置かない構成（HTTP のまま）で、`secure` 付きのリフレッシュ Cookie がどう扱われるか。ブラウザと接続先（localhost かどうか）に依存するため、実機で確かめていない。
