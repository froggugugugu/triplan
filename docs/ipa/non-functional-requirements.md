---
type: document
title: "非機能要件定義書"
description: "IPA 非機能要求グレード2018 の6大項目（可用性・性能/拡張性・運用/保守性・移行性・セキュリティ・システム環境/エコロジー）に沿って、triplan の実装から読める非機能面の事実と、未定義の目標値を整理した文書。"
tags: [ipa, 要件定義, 非機能要件, requirements, security, operations]
status: draft
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
    title: "server/src/・docker-compose*.yml・docker/・.github/workflows/・playwright.config.ts・e2e/a11y.spec.ts"
  - resource: "SECURITY.md"
    title: "セキュリティポリシー（脆弱性報告・サプライチェーン対策）"
  - resource: "docs/guide/self-host.md"
    title: "本番セルフホスト手順（バックアップ・更新）"
  - resource: "IPA 非機能要求グレード2018（6大項目・34中項目・116小項目）"
    title: "章立ての準拠元（雛形 src/shared/data/document-template-master.ts が挙げる出典）"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:06:51Z }
---

> 実装からのリバースエンジニアリングで起こした。各項目は「**実装から読める事実**」と「**目標値**」を分けて書く。
> 目標値（稼働率・応答時間・RTO/RPO など）は実装にも docs にも無いものが多く、その場合は**未定義**と書いた（数値は作っていない）。
> 業務面は [業務要件定義書](business-requirements.md)、機能面は [機能要件定義書](functional-requirements.md) を参照。

## 前提: 2つの動作モード

非機能面の性質はモードで大きく違うため、以下の各表はモードを分けて書く。

| | local モード（既定） | postgres モード |
| --- | --- | --- |
| 構成 | 静的ファイル（SPA）だけ。サーバーなし | web（nginx）＋ APIサーバー（Fastify・Node.js 22）＋ PostgreSQL 16 |
| データの置き場所 | 利用者のブラウザの localStorage | PostgreSQL（名前付きボリューム） |
| 利用者 | 1ブラウザ＝1人。認証なし | 複数人。ログイン必須 |
| 切替 | ビルド時の `VITE_STORAGE_MODE`（既定 `local`） | 同左 |

本番の構成例は `docker-compose.prod.yml`（3コンテナ）で、手順は [本番セルフホスト手順](../guide/self-host.md)。

## 可用性

| 項目 | 実装から読める事実 | 目標値 |
| --- | --- | --- |
| サービス提供時間 | 定義なし。local モードはサーバーに依存しない（静的ファイルの配信だけ） | **未定義** |
| 計画停止 | 更新手順は「`git pull` → `docker compose up -d --build`」でコンテナを入れ替える方式（[本番セルフホスト手順](../guide/self-host.md)）。無停止更新の仕組みは無い | 許容時間・頻度は**未定義** |
| 冗長化 | `docker-compose.prod.yml` は各サービス1コンテナ。DB のレプリケーション・フェイルオーバーの設定は無い | **未定義** |
| 自動再起動 | 3コンテナとも `restart: unless-stopped` | — |
| 起動順序 | `server` は `db` の healthcheck（`pg_isready`）が通ってから起動する | — |
| 死活確認 | `GET /api/health` が `{ status: 'ok', timestamp }` を返す。DB への接続は確かめない（`server/src/routes/health.ts`） | — |
| RTO（目標復旧時間） | 定義なし | **未定義** |
| RPO（目標復旧時点） | 定義なし。バックアップは手動の `pg_dump`（「運用・保守性」）で、取得の頻度は決まっていない | **未定義** |
| 同時編集 | postgres モードは楽観ロック。クライアントが `X-Expected-Updated-At` を送ったときだけ検証し、食い違えば `412` を返す（`server/src/routes/crud-factory.ts`） | — |
| データの整合 | 監査ログは業務操作と同じトランザクションで書く（`server/src/audit/record.ts`）。作業記録の再集計は担当者単位で直列化する（`server/src/daily-records/reconcile.ts`） | — |
| local モードの障害耐性 | データはブラウザの localStorage だけにある。ブラウザのデータを消すと失われる。退避はスナップショット（最大20件・同じ localStorage 内）と JSON エクスポート | — |

## 性能・拡張性

| 項目 | 実装から読める事実 | 目標値 |
| --- | --- | --- |
| 同時接続ユーザー数 | 定義なし。負荷試験のコード・結果はリポジトリに無い | **未定義** |
| スループット | 定義なし | **未定義** |
| 応答時間 | 定義なし。nginx の `/api/` 中継のタイムアウトは60秒（`docker/nginx.conf` の `proxy_read_timeout`） | **未定義** |
| 初回表示 | 全ページをルート単位で遅延ロードし、AG Grid・Recharts 系は別チャンクへ分ける。1000KB を超えるチャンクはビルド警告（`vite.config.ts` の `chunkSizeWarningLimit: 1000`）で、退行として扱う（[アーキテクチャ](../architecture.md)） | 数値目標は**未定義** |
| 応答の圧縮 | API の全応答を 1KB 以上で圧縮（br／gzip／deflate。`@fastify/compress`）。静的ファイルは nginx の gzip（1KB 以上） | — |
| 一覧取得の方式 | 一覧の `GET` は全行を返す（ページネーションなし）。クライアントが全件を保持して検索・ツリー構築をする設計。`server/src/app.ts` のコメントには「50案件×200タスクの projects 一覧が 6.28MB → 0.32MB」という圧縮の実測値がある | — |
| 静的アセットのキャッシュ | `/assets/` は1年・`immutable`（ファイル名にハッシュ） | — |
| クライアント側のキャッシュ | React Query の `staleTime` 5分・`retry` 1回（`src/main.tsx`） | — |
| local モードの規模 | localStorage の容量上限は約5MB。実用限界は概ね20〜30案件（3,000〜5,000タスク）（[データ永続化](../reference/project/persistence.md)。文書の記述で、本書では計測していない） | — |
| スケールアウト | 作業記録の日次反映は advisory lock で複数プロセスの同時実行に備えている（`server/src/daily-records/scheduler.ts`）。一方、日次ダイジェストの「今日は送信済み」の判定はプロセス内の変数とダイジェストのログによる（`server/src/index.ts`）。複数台構成の手順・検証は無い | **未定義** |
| DB 接続 | `pg` の `Pool` を既定値で使う（接続数の指定なし。`server/src/db/client.ts`） | **未定義** |
| データ量の増加・拡張計画 | 定義なし | **未定義** |

## 運用・保守性

| 項目 | 実装から読める事実 | 目標値 |
| --- | --- | --- |
| 監視 | 監視・アラート通知・メトリクス収集の仕組みはリポジトリに無い。使えるのは `GET /api/health` とコンテナのログ | 監視項目・条件は**未定義** |
| アプリのログ | Fastify のロガー（本番は `info`、それ以外は `debug`）が標準出力へ出す。パスワード・APIトークン・作業記録のメモ・`Authorization`・`Cookie` は伏せる（`server/src/app.ts` の `redact`） | 保存期間・容量は**未定義** |
| バックアップ（postgres） | 手順あり: `pg_dump` でプレーンSQLを取り、`psql` で戻す（[本番セルフホスト手順](../guide/self-host.md)）。**自動化・スケジュールは無い**。アプリの JSON エクスポートは業務データだけが対象で、ユーザー・監査ログ・作業記録のメモは含まない | 頻度・保存期間・保存場所は**未定義** |
| バックアップ（local） | スナップショット（最大20件）と JSON エクスポート／インポート（`/admin/data`） | **未定義** |
| リストアの検証 | リストア手順の記載はあるが、定期的な復旧訓練の定めは無い | **未定義** |
| 監査ログ | 「セキュリティ」を参照。削除は保持日数（365／180／90日）を指定した手動操作だけ | 保持期間は**未定義** |
| 保守作業の時間帯 | 定義なし | **未定義** |
| リリース | Conventional Commits から release-please がバージョンと CHANGELOG を作る。リリース時に Docker イメージ（web・server）を GitHub Container Registry へ公開（`.github/workflows/release-please.yml`・`docker-publish.yml`） | — |
| DB スキーマの更新 | Drizzle のマイグレーション。サーバーコンテナの起動時に自動適用（`docker/server.Dockerfile` の `CMD`） | — |
| 設定の検証 | サーバーは起動時に環境変数を Zod で検証し、不正なら起動しない（`server/src/env.ts`） | — |
| 品質ゲート（CI） | PR と main への push で、Biome・単体テスト・依存方向チェック・ビルド（クライアント／サーバー）と、local モードの E2E を実行（`ci.yml`・`e2e.yml`）。postgres モードの E2E は手動 | — |
| 品質ゲート（ローカル） | pre-commit で lint-staged（Biome）、pre-push で lint・型チェック・テスト・依存方向チェック（[プロジェクト情報](../project.md)） | — |
| 保守対象のバージョン | 最新リリース（`main`）だけ。過去バージョンへのバックポートはしない（`SECURITY.md`） | — |
| 依存の更新 | Dependabot が週次で PR を作る（クライアント・サーバー・GitHub Actions）。直接依存は完全一致のバージョンで固定 | — |
| 業務タイムゾーン | `APP_TIME_ZONE`（既定 `Asia/Tokyo`）。日次ダイジェストの時刻はサーバーのローカル時刻 | — |

## 移行性

| 項目 | 実装から読める事実 | 目標値・計画 |
| --- | --- | --- |
| 既存データの取込 | マスタCSV一括登録（メンバー／プロジェクト・タスク／アサイン。テンプレートのダウンロードあり）と、実績CSVの取込ウィザード（列マッピング）（[ルーティング](../reference/project/routing.md)「マスタCSV一括登録」） | 移行対象の種類・量は**未定義** |
| local → postgres | JSON エクスポートを `npm --prefix server run db:migrate-from-json` で PostgreSQL へ入れる（`server/src/scripts/migrate-to-postgres.ts`） | — |
| 環境間の移送 | JSON エクスポート／インポート。postgres モードのインポートは全業務データを置き換える破壊的操作で、admin 限定（`server/src/routes/database.ts`） | — |
| データの後方互換 | 新しいフィールドは `optional` で足し、古いデータの読込を壊さない（[データモデル](../data-model.md)「共通の原則」） | — |
| 他システムからの移行ツール | 特定のツール（Excel の様式・他の工数管理製品）専用の変換は無い。CSV の列マッピングで合わせる | — |
| 移行スケジュール | 定義なし | **未定義** |
| 移行品質基準（件数照合・金額照合など） | 定義なし。CSV取込には取込前の突合（ドライラン）がある | **未定義** |
| 並行稼働・切り戻し | 定義なし | **未定義** |

## セキュリティ

postgres モードの内容。local モードは認証・認可が無く、データは利用者のブラウザ内にだけある。

### 認証・認可要件

| 項目 | 実装から読める事実 | 根拠 |
| --- | --- | --- |
| 認証方式 | メールアドレス＋パスワード。パスワードは argon2id でハッシュ化。作成時は8文字以上 | `server/src/auth/password.ts`、`server/src/routes/users.ts` |
| アクセストークン | JWT（HS256）。有効期限は既定15分（`JWT_ACCESS_TTL_MIN`）。クライアントはメモリにだけ持ち、localStorage へ保存しない | `server/src/auth/jwt.ts`、`src/stores/auth-store.ts`、`SECURITY.md` |
| リフレッシュトークン | ランダム値（48バイト）。DB にはハッシュだけを保存。Cookie は `httpOnly`・`secure`・`sameSite: 'strict'`・`path: '/api/auth'`。有効期限は既定30日（`JWT_REFRESH_TTL_DAYS`）。使うたびに旧トークンを失効させて新しく発行する（ローテーション） | `server/src/routes/auth.ts` |
| ログアウト | リフレッシュトークンを失効させ、Cookie を消す | 同上 |
| ユーザー列挙への対策 | ユーザー不存在・無効化・パスワード違いを同じ文言の `401` で返す | 同上 |
| SSO | Azure AD／Google Workspace の接続設定を保存できるだけで、ログインのフロー（OIDC）は未実装 | `server/src/routes/sso-providers.ts` |
| ロール | 5種の線形階層 `admin ⊇ manager ⊇ editor ⊇ viewer ⊇ partner` | `src/shared/types/auth.ts`、`server/src/auth/rbac.ts` |
| 権限 | 8種（`users:manage`・`settings:manage`・`governance:approve`・`data:write`・`financials:read`・`data:read`・`people:sensitive-read`・`daily-records:proxy`）。判定はロール名でなく権限で行う | 同上。詳細は [ロール・権限設計](../reference/project/features-auth-governance.md) |
| 認可の実体 | サーバー側。画面のガード（`RequireAuth`・`FinancialAccessGuard`・`AdminAccessGuard`）は多層防御の一部 | `server/src/routes/crud-factory.ts` |
| 外部からのAPI | 公開API v1 は APIキー（`rpk_` で始まる。DB にはハッシュを保存）。Webhook 受信は URL シークレット（未設定なら全て `401`） | `server/src/auth/api-key.ts`、`server/src/routes/webhooks.ts` |

### 通信暗号化要件

| 項目 | 実装から読める事実 |
| --- | --- |
| HTTPS | アプリ・同梱の nginx は TLS を終端しない（`docker/nginx.conf` は80番で待ち受け）。同梱構成は HTTP（社内ネットワーク・VPN 内）を想定し、公開する場合は手前に HTTPS 終端のリバースプロキシを置く（[本番セルフホスト手順](../guide/self-host.md)） |
| Cookie との関係 | リフレッシュトークンの Cookie は `secure: true` で発行される。HTTP のまま（localhost 以外）で使ったときにセッションの復元が働くかは、本書では確かめていない（「未確定事項」） |
| 外部ツールへの通信 | 接続先 URL は https 必須（`SECURITY.md`、`server/src/external-tools/config.ts`） |
| DB との通信 | 同梱構成は Compose の内部ネットワーク上の平文接続（`DATABASE_URL` に TLS の指定なし） |

### 不正アクセス対策要件

| 項目 | 実装から読める事実 |
| --- | --- |
| 入力検証 | クライアントとサーバーの両方で Zod により検証 |
| CORS | 許可オリジンは `CORS_ORIGIN` の1つ。`credentials: true`（`server/src/app.ts`） |
| SSRF 対策 | 外部ツールの接続先はホスト許可リストで検証（Backlog・Jira はドメインの接尾辞、Asana・GitHub は固定URL） |
| レート制限・アカウントロック | **実装されていない**（`server/src/` と `server/package.json` を検索して該当なし） |
| セキュリティヘッダー | CSP・HSTS・`X-Frame-Options` などを付ける設定は、`docker/nginx.conf`・`server/src/app.ts`・`index.html` に見当たらない |
| コンテナの実行ユーザー | `docker/server.Dockerfile`・`docker/client.Dockerfile` に `USER` の指定は無い |
| 依存の脆弱性監査 | `npm audit --audit-level=high` を PR・main への push・週次（月曜）で実行し、high 以上で失敗させる（`security-audit.yml`） |
| 静的解析 | CodeQL（javascript-typescript）を PR・push・週次で実行（`codeql.yml`） |
| 受容済みのリスク | `drizzle-kit` が内包する esbuild の moderate 脆弱性（開発時の CLI だけで使う）（`SECURITY.md`） |
| 脆弱性の報告窓口 | GitHub の Private Vulnerability Reporting。受領の連絡は原則7日以内（`SECURITY.md`） |

### 個人情報・機密情報の取り扱い要件

| 情報 | 取り扱い |
| --- | --- |
| 金額情報（単価・予算・受注額・EVM金額） | `financials:read` が無いロール（partner）には、金額専用エンティティの `GET` を拒否し、混在するエンティティは金額フィールドをサーバーで落とす（`server/src/routes/crud-factory.ts`） |
| 担当者の希望（1on1 由来） | `people:sensitive-read`（admin・manager）だけが読める |
| 作業記録のメモ | 本人だけが読める。サーバーのログに出さず、JSON エクスポートにも含めない |
| 外部ツールの APIトークン・Webhook URL・SSO の clientSecret | AES-256-GCM で暗号化して保存し、API の応答には返さない（鍵は `SSO_ENCRYPTION_KEY`） |
| 秘密情報の管理 | 環境変数で渡す。実値はリポジトリに置かない（`deploy/env.example` をコピーして使う） |
| 個人情報の区分・保存期間・削除の手順 | **未定義**（担当者の氏名・メールアドレス・単価を保持するが、取り扱い方針の文書は無い） |

### セキュリティ監査ログの要件

| 項目 | 実装から読める事実 |
| --- | --- |
| 記録する操作 | 業務データの作成・更新・削除。更新は変更フィールドの差分、削除は削除直前の行を残す（`server/src/audit/record.ts`） |
| 記録する主体 | 操作者の id とメールアドレス（ユーザーが削除されても辿れるよう両方） |
| 記録の確実性 | 業務操作と同じトランザクションで書く（監査だけ失敗する状態を作らない） |
| 閲覧 | admin だけ（`users:manage`）。`/admin/audit-logs` |
| 削除 | 保持日数（365／180／90日）より古いものの一括削除だけ。個別の削除はできない。削除したこと自体も記録する（`server/src/routes/audit-logs.ts`） |
| 記録しないもの | ログインの成功・失敗、閲覧（`GET`）の履歴を監査ログへ書く処理は、`server/src/routes/auth.ts` と `crud-factory.ts` の読み取り経路には見当たらない |
| local モード | 監査ログは無い |

## システム環境・エコロジー

| 項目 | 実装から読める事実 | 目標値 |
| --- | --- | --- |
| クライアントのブラウザ | 自動テストは Chromium（Playwright の `Desktop Chrome`）だけ。対応ブラウザの一覧（`browserslist` など）は定義されていない。TypeScript のターゲットは ES2022 | 対応ブラウザ・バージョンは**未定義** |
| デバイス | デスクトップの画面幅でテストしている。モバイル端末のテストプロジェクトは無い | **未定義** |
| アクセシビリティ | E2E（`e2e/a11y.spec.ts`）で axe-core を使い、WCAG 2.0／2.1 の A・AA（`wcag2a`・`wcag2aa`・`wcag21a`・`wcag21aa`）の検出可能な違反が0件であることを、全画面・ダークモードの対象画面・主要ダイアログで検査する | — |
| 表示 | ダークモード対応。フォントはセルフホスト（CDN に依存しない） | — |
| サーバーの実行環境 | Node.js 22 以上・npm 11 以上（`package.json` の `engines`）。PostgreSQL 16（`postgres:16-alpine`）。配布は Docker イメージ（`node:22-slim`・`nginx:1.27-alpine`） | — |
| サーバーのOS・ハードウェア要件（CPU・メモリ・ディスク） | 定義なし | **未定義** |
| 外部サービスへの依存 | 実行時に必須の外部サービスは無い（外部ツール連携・通知は任意） | — |
| 言語・通貨 | 日本語、金額は「万円」表記で固定 | — |
| ライセンス | MIT（`LICENSE`） | — |
| 設置環境（耐震・停電対策） | 定義なし（セルフホスト先に依存） | **未定義** |
| 消費電力・環境負荷 | 定義なし | **未定義** |

## 受入れ基準（非機能要件）

目標値が決まっている項目は、実装が自動で検査しているものだけである。それ以外は目標値を決めてから測定方法を定める。

| 大項目 | 指標 | 目標値 | 測定方法 |
| --- | --- | --- | --- |
| 可用性 | 稼働率・RTO・RPO | **未定義** | 未定義 |
| 性能・拡張性 | 応答時間・同時接続数 | **未定義** | 未定義（負荷試験なし） |
| 性能・拡張性 | ビルド後のチャンクサイズ | 1000KB を超えるチャンクが無い（超えるとビルド警告） | `npm run build` の警告 |
| 運用・保守性 | CI の品質ゲート | lint・テスト・依存方向・ビルドがすべて成功 | `ci.yml`・`e2e.yml` |
| 運用・保守性 | バックアップの取得・復旧 | **未定義** | 未定義 |
| 移行性 | 移行後の照合 | **未定義** | 未定義 |
| セキュリティ | 依存の既知の脆弱性 | high 以上が0件 | `npm audit --audit-level=high`（`security-audit.yml`） |
| セキュリティ | 静的解析 | CodeQL を実行（合否の基準は**未定義**） | `codeql.yml` |
| システム環境・エコロジー | アクセシビリティ | WCAG 2.1 A／AA の検出可能な違反0件 | `e2e/a11y.spec.ts`（axe-core） |

## 未確定事項

実装から読み取れなかったが、本来この文書で決めるべき事項。

- **可用性**: サービス提供時間、計画停止の許容時間、稼働率、RTO、RPO、冗長構成の要否
- **性能**: 想定する同時接続数・データ量（案件数・タスク数・要員数）、応答時間の目標、負荷試験の実施、全件取得方式のままで足りる規模の上限
- **運用**: 監視の項目と通知先、ログの保存先と保存期間、`pg_dump` の頻度・世代数・保存場所、復旧訓練、保守の時間帯、運用体制（誰が admin か、障害時の連絡先）
- **監査**: 監査ログの保持期間（365／180／90日のどれか、あるいは削除しないか）、ログイン履歴・閲覧履歴を残す必要があるか
- **移行**: 移行対象のデータと量、移行のスケジュール、照合の基準、並行稼働と切り戻しの方針
- **認証**: SSO を必須にするか（現状はログインのフローが未実装）、パスワードの方針（長さ以外の条件・有効期限）、利用者自身によるパスワードの変更・再設定の手段（ユーザー更新APIのスキーマにパスワードの項目は無い）、多要素認証の要否
- **不正アクセス対策**: ログイン試行のレート制限・アカウントロックの要否、セキュリティヘッダー（CSP・HSTS など）をどの層で付けるか、コンテナを非 root で動かすか
- **通信**: HTTPS を必須にするか、終端する場所。HTTP 構成（localhost 以外）で `secure` 属性つきのリフレッシュ Cookie が機能するかの確認
- **個人情報**: 担当者の氏名・メールアドレス・単価・作業記録の取り扱い区分、保存期間、退職者のデータの扱い
- **環境**: 対応ブラウザとバージョン、モバイル対応の要否、サーバーのサイジング（CPU・メモリ・ディスク）、設置場所
- **複数台構成**: APIサーバーを複数台で動かすか（日次ダイジェストの重複送信の防止が台数をまたいで効くかは未検証）
