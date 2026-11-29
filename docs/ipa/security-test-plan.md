---
type: document
title: "セキュリティテスト計画書"
description: "実装済みのセキュリティ対策と、それを確かめている既存テスト・自動検査の対応表。OWASP Top 10 の観点で未実施の検査を洗い出す。"
tags: [ipa, セキュリティ試験, security, test-plan]
status: draft
sources:
  - resource: "リポジトリ実装（ブランチ docs/ipa-techdocs-okf・コミット 557e48d 時点）: server/src/auth/・server/src/routes/・server/src/app.ts・.github/workflows/・SECURITY.md"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱の IPA 準拠テンプレート「セキュリティテスト計画書」（章立ての雛形）"
  - resource: "IPA 非機能要求グレード2018"
    title: "IPA 非機能要求グレード2018 セキュリティ項目"
  - resource: "IPA セキュリティ要件リスト活用ガイドブック"
    title: "IPA セキュリティ要件リスト活用ガイドブック"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:07:43Z }
---

## 目的・スコープ

既に動いている実装からリバースエンジニアリングで起こした計画書。**いま入っている対策**と
**それを確かめている検査**を対応づけ、足りない検査を「未実施の観点」として示す。

| 項目 | 内容 |
| --- | --- |
| 対象 | postgres モードの API サーバー（`server/`）、クライアント（`src/`）、配布構成（`docker/`・`docker-compose.prod.yml`）、依存パッケージ |
| 対象外 | local モードの認証・認可（サーバーも認証も持たない単一ユーザー動作のため、検査対象はブラウザ内の保存内容に限る） |
| 前提 | 認可の実体はサーバー側。クライアントの出し分けは利便性のためのもの（`server/src/auth/rbac.ts` 冒頭コメント） |
| 脆弱性の報告窓口 | GitHub の Private Vulnerability Reporting（`SECURITY.md`） |

関連文書: [ロール・権限・監査証跡の仕様](../reference/project/features-auth-governance.md)／
[外部連携の仕様](../reference/project/features-integration.md)／
[サーバー・認証まわりの過去事例](../reference/patterns/pitfalls-server-auth.md)／
[セルフホスト手順](../guide/self-host.md)

## セキュリティ試験の種別

| 種別 | 現状 | 手段 | 実行契機 |
| --- | --- | --- | --- |
| 静的解析（SAST） | 実施中 | CodeQL（`javascript-typescript`、クエリ `security-and-quality`）。`.github/workflows/codeql.yml` | PR・`main` への push・週次（火曜 00:00 UTC）・手動 |
| 依存の脆弱性監査（SCA） | 実施中 | `npm audit --audit-level=high` をクライアントとサーバーで別ジョブ実行。`.github/workflows/security-audit.yml` | PR・`main` への push・週次（月曜 00:00 UTC）・手動 |
| 依存の更新 | 実施中 | Dependabot（npm ルート・`/server`・GitHub Actions、週次）。`.github/dependabot.yml` | 週次 |
| 単体テスト（認証部品） | 実施中 | Vitest。`server/src/auth/__tests__/` | `ci.yml` の `server` ジョブ、pre-push はクライアント側のみ |
| 結合テスト（認可・監査・秘匿） | 実施中 | Vitest＋Testcontainers（postgres:16-alpine）、`fastify.inject()` | `ci.yml` の `server` ジョブ |
| ロール別 E2E | 実施中（手動起動） | Playwright。`e2e-postgres/persona-journeys.spec.ts` ほか | `npm run e2e:postgres`（Docker 必須。CI では実行していない。`e2e.yml` 冒頭コメント） |
| 動的スキャン（DAST） | **未実施** | リポジトリにツール・設定なし | — |
| ペネトレーションテスト | **未実施** | リポジトリに計画・記録なし | — |
| コンテナイメージのスキャン | **未実施** | `docker-publish.yml` にスキャン工程なし | — |
| シークレット混入の検査 | **未整備**（CI に専用工程なし） | — | — |

## チェック項目

### 認証

| 対策（実装） | 根拠 | 確かめているテスト |
| --- | --- | --- |
| パスワードは argon2id でハッシュ化。照合時の例外は false 扱い | `server/src/auth/password.ts` | `server/src/auth/__tests__/password.test.ts` |
| パスワード長は8文字以上（管理画面からの作成・CLI の両方） | `server/src/routes/users.ts`・`server/src/scripts/create-admin.ts` | 専用テストは未確認 |
| アクセストークンは JWT（HS256）。有効期限は `JWT_ACCESS_TTL_MIN`（既定15分） | `server/src/auth/jwt.ts`・`server/src/env.ts` | `server/src/auth/__tests__/jwt.test.ts` |
| リフレッシュトークンは不透明な乱数（48バイト）。DB にはペッパー付き SHA-256 ハッシュだけを保存 | `server/src/auth/jwt.ts` | `server/src/auth/__tests__/jwt.test.ts` |
| リフレッシュ時にローテーション（旧トークンを即時失効）。失効・期限切れ・無効ユーザーは 401 で Cookie を消す | `server/src/routes/auth.ts` | **HTTP 経路のテストなし**（未実施の観点 1） |
| リフレッシュトークンの Cookie は `httpOnly`・`secure`・`sameSite: 'strict'`・`path: '/api/auth'` | `server/src/routes/auth.ts` | **テストなし**（未実施の観点 1） |
| ログイン失敗の応答は「利用者なし・無効・SSO 専用・パスワード誤り」で同一文言（ユーザー列挙の防止） | `server/src/routes/auth.ts` | 専用テストは未確認 |
| アクセストークンはクライアントのメモリだけに置く（localStorage／sessionStorage に保存しない） | `src/stores/auth-store.ts`・`SECURITY.md` | `src/stores/__tests__/auth-store.test.ts` |
| 自己登録のエンドポイントを持たない。最初の admin は CLI で作る | `server/src/scripts/create-admin.ts` | — |
| 未認証は保護ページへ入れずログインへ送る | `src/features/auth/` | `src/features/auth/components/__tests__/RequireAuth.test.tsx`・`e2e-postgres/smoke.spec.ts`・`e2e-postgres/logout.spec.ts` |
| SSO は**接続設定の保存・参照だけ**。OIDC の認可コードフロー（`/authorize`・`/callback`）は未実装 | `server/src/routes/sso-providers.ts` 冒頭コメント | 設定 API の専用テストは未確認 |
| SSO の `clientSecret` は AES-256-GCM で暗号化して保存し、応答には `hasSecret` の真偽だけを返す | `server/src/auth/crypto.ts`・`server/src/routes/sso-providers.ts` | `server/src/auth/__tests__/crypto.test.ts`（暗号部品のみ） |

### 認可

権限マトリクス（`server/src/auth/rbac.ts` の `ROLE_PERMISSIONS`。クライアント側 `src/shared/types/auth.ts` と値を一致させる運用）。

| 権限 | admin | manager | editor | viewer | partner |
| --- | :-: | :-: | :-: | :-: | :-: |
| `users:manage` | ○ | | | | |
| `settings:manage` | ○ | ○ | | | |
| `governance:approve` | ○ | ○ | | | |
| `daily-records:proxy` | ○ | ○ | | | |
| `people:sensitive-read` | ○ | ○ | | | |
| `data:write` | ○ | ○ | ○ | | |
| `financials:read` | ○ | ○ | ○ | ○ | |
| `data:read` | ○ | ○ | ○ | ○ | ○ |

| 対策（実装） | 根拠 | 確かめているテスト |
| --- | --- | --- |
| ルートごとに `fastify.authenticate` と `requirePermission(...)` を `preHandler` で明示する。未知のロール値は 403（フェイルクローズ） | `server/src/auth/plugin.ts`・`server/src/auth/rbac.ts` | `server/src/auth/__tests__/rbac.test.ts`・`src/shared/types/__tests__/auth.test.ts` |
| admin 限定: ユーザー管理、SSO 設定、API キー、監査証跡、`/api/database/export`・`/api/database/import` | `server/src/routes/users.ts`・`sso-providers.ts`・`api-keys.ts`・`audit-logs.ts`・`database.ts` | `full-stack.integration.test.ts`「editorロールはadmin限定エンドポイント（database export）を403で拒否される」「managerロールは…ユーザー管理は403」 |
| 自分自身のロール降格・無効化を禁止 | `server/src/routes/users.ts` | 専用テストは未確認 |
| 金額専用エンティティの GET は `financials:read` 必須。混在エンティティは行単位でフィールドを落とす（`redactRow`） | `server/src/routes/crud-factory.ts` | `full-stack.integration.test.ts`「partnerロールの権限境界: 金額系は403・混在エンティティはフィールドマスク・書き込みは全拒否」 |
| 全社設定は `settings:manage`、月次締めは `governance:approve` | `server/src/routes/app-settings.ts`・`server/src/routes/entities/actuals.ts` | 同「appSettings専用ルート…権限境界」「月次締めイベント: governance権限境界…」 |
| ロール別に画面が成立し、越権操作がサーバーで拒否される | — | `e2e-postgres/persona-journeys.spec.ts`（5ロールの到達と「反証」ケース） |
| クライアント側のページガード | `FinancialAccessGuard`・`AdminAccessGuard` | `src/shared/components/__tests__/FinancialAccessGuard.test.tsx`・`src/shared/hooks/__tests__/use-financial-visibility.test.tsx`（`AdminAccessGuard` の単体テストは未確認） |

### 情報の秘匿

| 対策（実装） | 根拠 | 確かめているテスト |
| --- | --- | --- |
| 日次の作業記録のメモは本人だけが読める（代理入力者は自分が書いた分のみ）。管理者の GET・書込み応答・監査証跡・エクスポート・DB エラー応答に本文を出さない | `server/src/daily-records/`・`server/src/db/export-database.ts` | `server/src/daily-records/__tests__/note-visibility.test.ts`・`daily-records.integration.test.ts`（「本人以外も…メモは読めない」「反証: 管理者のGET・書込み応答・監査証跡のどこにもメモの本文が出ない」「エクスポートにメモが出ず…」ほか） |
| ログから `req.body.password`・`req.body.apiToken`・`req.body.note`・`authorization`・`cookie` を伏せる | `server/src/app.ts`（`logger.redact`） | **テストなし**（未実施の観点 6） |
| 外部ツールの API トークン、通知チャンネルの Webhook URL・API トークンは AES-256-GCM で暗号化して保存し、応答に返さない | `server/src/routes/external-tools.ts`・`server/src/routes/notifications.ts` | `full-stack.integration.test.ts`「外部ツール接続API: 暗号化at-rest・3値PATCH・入力検証・RBAC境界」「通知チャンネル管理API: シークレット非返却…」 |
| 公開 API v1 のキーは発行時に一度だけ平文を返し、保存は SHA-256 ハッシュのみ。無効化したキーは 401 | `server/src/auth/api-key.ts`・`server/src/routes/api-keys.ts` | `server/src/auth/__tests__/api-key.test.ts`・`full-stack.integration.test.ts`「公開API v1: キー発行→認証→read-only集計→失効401・OAS配信」 |

### 監査証跡

| 対策（実装） | 根拠 | 確かめているテスト |
| --- | --- | --- |
| 業務操作と同一トランザクションで追記。失敗した操作は残らない | `server/src/audit/record.ts`・`crud-factory.ts` | `full-stack.integration.test.ts`「監査証跡: create/update/deleteが記録され…」「失敗した操作は証跡に残らない」「一括更新（batch）も1件ずつ記録される」・`server/src/audit/__tests__/diff.test.ts` |
| パスワードを証跡に載せない | `server/src/routes/users.ts` | 同「ユーザーのロール変更が記録され、パスワードは証跡に載らない」 |
| 追記・更新・個別削除の API を持たない。削除は保持日数（365／180／90）指定の一括パージだけで、基準時刻はサーバー時計。パージ自体も記録する | `server/src/routes/audit-logs.ts` | 同「監査証跡のパージ: 期間指定でのみ削除でき、操作自体も証跡に残る」「監査証跡の参照API: 絞り込み・権限境界・書き込み経路の不在」 |

### 入力検証・通信・外部連携

| 対策（実装） | 根拠 | 確かめているテスト |
| --- | --- | --- |
| 作成・更新のボディは Zod で検証（クライアントと共有する `src/shared/types/`）。id は `z.guid()` | `server/src/routes/crud-factory.ts` | `full-stack.integration.test.ts` 各 CRUD ケース、`daily-records.integration.test.ts`（4001字拒否・NUL 文字 400 ほか） |
| 環境変数を起動時に Zod で検証し、不正なら起動しない（鍵長の下限を含む） | `server/src/env.ts` | 専用テストは未確認 |
| CORS は `CORS_ORIGIN` の単一オリジン・`credentials: true`・メソッド明示 | `server/src/app.ts` | `full-stack.integration.test.ts`「CORS: 楽観ロックのカスタムヘッダーがプリフライトで許可される」（許可側のみ。拒否側は未実施の観点 5） |
| 外部ツールの接続先 URL は https 必須＋ツール別のホスト許可リスト（SSRF 対策） | `server/src/external-tools/config.ts` | `server/src/external-tools/__tests__/config.test.ts` |
| Webhook 受信は URL のシークレット（`?secret=`）を `timingSafeEqual` で照合。`TASK_WEBHOOK_SECRET` 未設定なら全て 401 | `server/src/routes/webhooks.ts` | `full-stack.integration.test.ts`「Webhook受信: シークレット認証・generic適用・外部ID学習・冪等」 |
| 楽観ロック（`X-Expected-Updated-At` 不一致は 412） | `server/src/routes/crud-factory.ts` | 同「楽観ロック: 期待updatedAtと食い違う更新を412で拒否する」 |
| 画面でのメモ表示に `dangerouslySetInnerHTML` を使わない（`src/` 全体で使用箇所なし） | `src/features/daily-records/utils/note-links.ts` | 専用テストは未確認 |

### 実装に無いもの（調べた結果）

| 項目 | 調べた結果 |
| --- | --- |
| レート制限・ログイン試行のロックアウト | 無し。`server/src/` と両 `package.json` に rate-limit 系の記述なし |
| セキュリティヘッダー（CSP・HSTS・X-Frame-Options 等） | 無し。`server/src/app.ts` に helmet 等の登録なし、`docker/nginx.conf` に該当 `add_header` なし（`/assets/` の `Cache-Control` のみ） |
| Webhook の署名検証（HMAC。GitHub の `X-Hub-Signature-256` 等） | 無し。認証は URL シークレットのみ |
| TLS 終端 | 同梱構成は HTTP。HTTPS は手前のリバースプロキシに任せる（[セルフホスト手順](../guide/self-host.md)）。一方リフレッシュ Cookie は `secure: true` 固定 |
| アクセストークンの即時失効 | 無し。`fastify.authenticate` は JWT の検証だけで DB を見ない（`server/src/auth/plugin.ts`）。ロール変更・無効化が効くのは次のリフレッシュ以降 |
| 通知チャンネルの Webhook URL のホスト制限 | `z.string().url()` の形式検証のみ（`server/src/routes/notifications.ts`）。外部ツール接続のような許可リストは見当たらない |
| CSV 出力の数式インジェクション対策 | `src/`・`server/src/` に該当する記述を検索して見つからなかった |

## 未実施の観点（OWASP Top 10:2021 との対応）

| # | OWASP | 未実施・不足している検査 |
| --- | --- | --- |
| 1 | A07 識別と認証の失敗 | `/api/auth/refresh`・`/api/auth/logout` の HTTP 経路テスト（ローテーション後の旧トークン再利用、失効・期限切れ、無効ユーザー、Cookie 属性）。テストコード中に両エンドポイントの呼び出しは見つからない |
| 2 | A07 | 総当たり・パスワードスプレーへの耐性（レート制限が無いため、対策の要否判断から必要） |
| 3 | A01 アクセス制御の不備 | 全ルートを機械的に列挙して「`preHandler` の付け忘れが無い」ことを確かめる検査。現状は代表エンドポイントの結合テストとロール別 E2E |
| 4 | A01 | ロール変更・無効化の直後に、発行済みアクセストークンで操作できる時間の確認 |
| 5 | A05 セキュリティ設定のミス | セキュリティヘッダーの検査、許可外オリジンからの CORS 拒否、本番コンテナ構成の設定検査 |
| 6 | A09 ログと監視の失敗 | ログの `redact` が効いていることの検査、認証失敗・403 の記録と監視（監査証跡は成功した業務操作のみが対象） |
| 7 | A03 インジェクション | DAST によるインジェクション・XSS の検査、CSV の数式インジェクション、Markdown／メモ表示の XSS |
| 8 | A10 SSRF | 通知チャンネルの Webhook URL を内部アドレスへ向けた場合の挙動 |
| 9 | A02 暗号化の失敗 | 鍵（`JWT_ACCESS_SECRET`・`JWT_REFRESH_PEPPER`・`SSO_ENCRYPTION_KEY`）のローテーション手順と、交換後の既存データの扱い。HTTPS 終端を置いた構成での通信確認 |
| 10 | A06 脆弱で古いコンポーネント | コンテナのベースイメージ（`node:22-slim`・`nginx:1.27-alpine`・`postgres:16-alpine`）の脆弱性スキャン。moderate 以下の npm 脆弱性はゲート対象外 |
| 11 | A08 ソフトウェアとデータの整合性 | 公開イメージの署名・SBOM。`/api/database/import` へ細工した JSON を入れたときの挙動（スキーマ検証は通るが業務整合を欠くデータ） |
| 12 | A04 安全でない設計 | 脅威モデリングの記録。Webhook の URL シークレットがプロキシ・アクセスログに残る点の評価 |

## ツール・評価基準

| ツール | 用途 | 設定 |
| --- | --- | --- |
| CodeQL | 静的解析 | `.github/workflows/codeql.yml` |
| npm audit | 依存の既知脆弱性 | `.github/workflows/security-audit.yml` |
| Dependabot | 依存の更新 | `.github/dependabot.yml` |
| Vitest＋Testcontainers | 認可・秘匿・監査の結合テスト | `npm --prefix server run test:run`（Docker 必須） |
| Playwright | ロール別 E2E | `npm run e2e:postgres`（Docker 必須） |
| DAST・イメージスキャン・シークレット検査のツール | **未選定** | — |

## 脆弱性重大度分類

| 対象 | リポジトリで決まっていること |
| --- | --- |
| 依存の脆弱性 | npm audit の重大度で **high 以上をゲート**（`--audit-level=high`）。moderate 以下は CI を落とさない |
| 受容済みリスク | `server/` の `drizzle-kit` が内包する esbuild の moderate 脆弱性（開発 CLI のみで使用。`SECURITY.md`） |
| アプリ固有の脆弱性の重大度分類（CVSS 等の基準と対応期限） | **未定義** |

## 合格基準

| 基準 | 判定手段 | 状態 |
| --- | --- | --- |
| high 以上の依存脆弱性が0件 | `npm audit --audit-level=high`（ルートと `server/`） | 機械判定あり |
| CodeQL が完走している | `codeql.yml` | 機械判定あり（アラート件数でのゲート設定はリポジトリからは読み取れない） |
| サーバーの単体・結合テストが全件成功 | `npm --prefix server run test:run` | 機械判定あり |
| ロール別 E2E が全件成功 | `npm run e2e:postgres` | 手動起動 |
| DAST・ペネトレーションテストの合格基準 | — | **未定義** |

## 未確定事項

- DAST・ペネトレーションテストを実施するか、実施する場合の対象環境・ツール・時期・担当。
- アプリ固有の脆弱性の重大度分類と対応期限。`SECURITY.md` が定めるのは受領連絡の目安（原則7日以内）のみ。
- レート制限・セキュリティヘッダー・Webhook の署名検証を追加するか、リバースプロキシ側に任せるかの方針。
- SSO（OIDC フロー）の実装時期。実装後は本計画に認可コードフローの検査を追加する必要がある。
- CodeQL のアラートをマージの必須条件にしているか（ブランチ保護の設定はリポジトリのファイルからは確認できない）。
- 「専用テストは未確認」とした行は、テスト名の検索で該当が見つからなかったもの。大きな結合テストの本文中で副次的に確かめている可能性は残る。
