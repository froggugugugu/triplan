---
type: document
title: "外部インタフェース設計書"
description: "クライアント⇔API サーバーの内部 API 全ルート、公開 API v1、外部ツール連携、通知、SSO 設定、CSV 入出力について、方向・プロトコル・認証・エラー時の扱い・再試行の有無を実装から起こした設計書。"
tags: [ipa, 基本設計, 外部インタフェース, api, integration]
status: draft
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
    title: "server/src/routes/・server/openapi/v1.yaml・server/src/external-tools/・server/src/notifications/・server/src/auth/・src/shared/utils/csv-utils.ts"
  - resource: "IPA 機能要件の合意形成ガイド 外部インタフェース編"
    title: "章立ての出典（アプリ同梱の IPA 準拠テンプレート「外部インタフェース設計書」）"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:07:51Z }
---

## この文書の位置づけ

- 動いている実装からのリバースエンジニアリングで作成した。章立ては、アプリ同梱の IPA 準拠テンプレート（`src/shared/data/document-template-master.ts` の「外部インタフェース設計書」）に従う。
- サーバー（`server/`）を使うのは postgres モードだけ。local モードの外部インタフェースは、ブラウザ内で完結する CSV・JSON ファイルの入出力だけである。
- 機能の経緯・設計判断は [外部連携の機能リファレンス](../reference/project/features-integration.md)、[認証・ガバナンス](../reference/project/features-auth-governance.md)、[サーバーの構成](../reference/architecture/server.md) を参照。設定手順は [外部ツール接続の設定](../guide/external-tools-setup.md) と [連携ガイド](../guide/integration.md)。

## 外部システム関連図

```mermaid
flowchart LR
  subgraph browser["ブラウザ"]
    client["クライアント（React）"]
    files["CSV / JSON ファイル"]
  end
  subgraph srv["API サーバー（Fastify）"]
    internal["内部 API /api/*"]
    v1["公開 API /api/v1/*"]
    hook["Webhook 受信 /api/webhooks/tasks/:source"]
    notif["通知の送信"]
    create["API 起票"]
  end
  db[("PostgreSQL")]
  tools["Backlog / Jira / Asana / GitHub"]
  chat["Slack / Teams / Google Chat / Discord / Chatwork / 汎用 Webhook"]
  ext["外部システム（BI・会計・スクリプト）"]

  client -- "HTTPS・JSON・Bearer JWT" --> internal
  client <-- "ファイルの読込・ダウンロード" --> files
  internal --> db
  ext -- "X-Api-Key" --> v1
  tools -- "POST ?secret=" --> hook
  create -- "HTTPS・API トークン" --> tools
  notif -- "HTTPS POST" --> chat
```

## 外部インタフェース一覧

| IF-ID | IF名 | 相手 | 方向 | データ | 連携方式 | タイミング |
| --- | --- | --- | --- | --- | --- | --- |
| IF-01 | 内部 API | クライアント（ブラウザ） | 双方向（要求→応答） | 全業務データ | HTTP・JSON・JWT | 画面操作のたび |
| IF-02 | 公開 API v1 | 外部システム | 出力（読み取り専用） | 請求・収支・明細・案件・EVM・アラート | HTTP・JSON・API キー | 相手の要求時 |
| IF-03 | API 起票 | Backlog・Jira・Asana・GitHub | 出力 | WBS のリーフタスク | 各ツールの REST API | 利用者の実行時 |
| IF-04 | 完了同期 Webhook | Backlog・Jira・Asana・GitHub・汎用 | 入力 | タスクの完了・再開 | HTTP POST・URL シークレット | 相手のイベント発生時 |
| IF-05 | 通知 | Slack・Teams・Google Chat・Discord・Chatwork・汎用 | 出力 | 締め・変更管理の決定・日次ダイジェスト | HTTP POST | イベント発生時／毎日の指定時刻／手動 |
| IF-06 | SSO 設定 | Azure AD・Google Workspace | （設定の保存のみ） | 接続設定 | — | 認可コードフローは未実装 |
| IF-07 | CSV・JSON ファイル | 利用者の手元のファイル | 入出力 | 実績・完了・マスタ・帳票・全データ | ブラウザ内のファイル読込・ダウンロード | 利用者の操作時 |

## 個別インタフェース設計

### IF-01 内部 API（クライアント⇔API サーバー）

#### 通信方式・セキュリティ

| 項目 | 内容 | 正本 |
| --- | --- | --- |
| プロトコル | HTTP・JSON。既定ポート 3001（`PORT`） | `server/src/env.ts` |
| 認証 | `Authorization: Bearer <アクセストークン>`。JWT（HS256）、有効期限は既定15分 | `server/src/auth/jwt.ts`・`plugin.ts` |
| セッション継続 | リフレッシュトークンを httpOnly・Secure・SameSite=Strict の Cookie（`refresh_token`、Path `/api/auth`）で渡す。有効期限は既定30日。更新のたびに旧トークンを失効させる（ローテーション）。DB にはハッシュだけを保存 | `server/src/routes/auth.ts` |
| パスワード | Argon2 で検証 | `server/src/auth/password.ts` |
| 認可 | ルートごとの `preHandler` で権限を要求（下表）。ロールは `admin ⊇ manager ⊇ editor ⊇ viewer ⊇ partner` | `server/src/auth/rbac.ts` |
| CORS | 許可オリジンは `CORS_ORIGIN`（既定 `http://localhost:5173`）、`credentials: true` | `server/src/app.ts` |
| 圧縮 | 1KB 以上の応答を br／gzip／deflate で圧縮 | 同上 |
| ログの秘匿 | `password`・`apiToken`・`note`・`authorization`・`cookie` をログから除く | 同上 |

権限とロールの対応（`ROLE_PERMISSIONS`）:

| 権限 | admin | manager | editor | viewer | partner |
| --- | :-: | :-: | :-: | :-: | :-: |
| `users:manage` | ○ | | | | |
| `settings:manage`・`governance:approve`・`people:sensitive-read`・`daily-records:proxy` | ○ | ○ | | | |
| `data:write` | ○ | ○ | ○ | | |
| `financials:read` | ○ | ○ | ○ | ○ | |
| `data:read` | ○ | ○ | ○ | ○ | ○ |

#### エラーハンドリング

| ステータス | 意味 | クライアントの扱い |
| --- | --- | --- |
| 400 | 入力検証エラー（Zod の issues）、業務ルール違反（`CrudValidationError`）、FK 違反 | 楽観的更新を戻してトースト |
| 401 | 未認証・トークン切れ | 1回だけリフレッシュして再送（`src/infrastructure/adapters/authenticated-fetch.ts`） |
| 403 | 権限不足 | 利用者の操作でない読込の403は通知しない（`src/stores/persistence-error.ts`） |
| 404 | 対象なし | 楽観的更新を戻す |
| 409 | 一意制約違反（23505）・排他制約違反（23P01） | 同上 |
| 412 | 楽観ロックの競合（`X-Expected-Updated-At` と食い違い） | 戻して再読込を促す文言を出す |
| 500 | 想定外 | 同上 |

- 応答本文は `{ "error": <文字列 または Zod の issues> }`。
- 再試行: クライアントは401のときだけ1回再送する。それ以外の自動再試行は無い。
- 楽観ロックの詳細は [詳細設計書](detailed-design.md) を参照。

#### 汎用 CRUD ルート（`registerCrudRoutes`）

`server/src/routes/crud-factory.ts` が、1エンティティにつき次のルートを登録する。応答は素の配列・オブジェクト（ラップしない）。

| メソッド | パス | 権限 | 概要 |
| --- | --- | --- | --- |
| GET | `<path>` | 認証＋読取ガード（あれば） | 全件を返す（ページングなし） |
| POST | `<path>` | 認証＋書込ガード | 作成。クライアント生成の `id` を受け付ける。201 |
| PATCH | `<path>/:id` | 認証＋書込ガード | 部分更新。`X-Expected-Updated-At` があれば楽観ロック |
| DELETE | `<path>/:id` | 認証＋書込ガード | 削除。204 |
| PATCH | `<path>/batch` | 認証＋書込ガード | `{ patches: [{ id, patch }] }` を1トランザクションで更新 |

- 書込ガードの既定は `data:write`。追記専用（`readOnly: true`）は GET と POST だけを登録する。
- 作成・更新・削除は、同じトランザクションで監査証跡（`audit_logs`）へ記録する。

対象は41エンティティ（パスはすべて `/api/` の下）:

| パス | 読取ガード | 書込ガード | 追記専用 | 個別の処理 | 定義ファイル（`routes/entities/`） |
| --- | --- | --- | :-: | --- | --- |
| `divisions`・`sections`・`companies` | — | 既定 | | | `organization.ts` |
| `techTagCategories`・`techTagSubCategories`・`techTags` | — | 既定 | | | `tech-tags.ts` |
| `members` | — | 既定 | | 金額フィールドのマスク（`redactRow`） | `members.ts` |
| `projects` | — | 既定 | | 締め済み月のガード・金額マスク | `projects.ts` |
| `efforts` | — | 既定 | | | `projects.ts` |
| `taskSyncLogs` | — | 既定 | ○ | | `projects.ts` |
| `assignments` | — | 既定 | | 稼働率上限・締め済み月・日次管理の月のガード、読込前の再集計 | `assignments.ts` |
| `assignmentNotes`・`assignmentSnapshots` | — | 既定 | | 作成・更新前の補正 | `assignment-notes.ts` |
| `riskEntries` | — | 既定 | | | `risks.ts` |
| `orgDesignDrafts` | — | 既定 | | | `org-design.ts` |
| `memberPreferences` | —（行を絞る） | `people:sensitive-read`＋`data:write` | | 権限が無ければ本人分だけ返す | `org-design.ts` |
| `monthlyActualsConfirmations` | — | 既定 | | | `actuals.ts` |
| `actualsImportLogs` | — | 既定 | ○ | | `actuals.ts` |
| `monthlyCloseEvents` | — | `governance:approve` | ○ | 実行者をサーバーが記録、作成後に通知 | `actuals.ts` |
| `scheduleEntries`・`dependencies`・`scheduleSettingsEntries` | — | 既定 | | | `schedule.ts` |
| `wbsTemplates`・`wbsColumnSettingsEntries` | — | 既定 | | | `wbs-templates.ts` |
| `documentTemplates` | — | 既定 | | | `document-templates.ts` |
| `personnelPlans` | `financials:read` | 既定 | | | `personnel-plan.ts` |
| `skillEvaluations`・`skillRoadmapGoals` | — | 既定 | ○ | | `skills.ts` |
| `projectProgressEntries` | — | 既定 | | | `project-progress.ts` |
| `projectBaselines` | `financials:read` | 既定 | | 作成前の補正 | `project-baselines.ts` |
| `estimateSnapshots` | `financials:read` | 既定 | | 作成前の補正・削除前の検証 | `estimate-snapshots.ts` |
| `changeRequests` | `financials:read` | 既定 | | 承認・却下で通知 | `commerce.ts` |
| `billingMilestones` | `financials:read` | 既定 | | | `commerce.ts` |
| `csvMappingProfiles` | — | 既定 | | | `csv-mapping.ts` |
| `divisionBudgets`・`budgetBreakdowns`・`aiUsageProviders`・`aiUsageEntries`・`aiUsageMemberAllocations`・`saasContracts` | `financials:read` | 既定 | | | `budget.ts` |
| `budgetAdjustments` | `financials:read` | 既定 | ○ | | `budget.ts` |

ルート数: 追記専用6×2＋それ以外35×5＝187。

#### 個別ルート（48）

| メソッド | パス | 権限 | 概要 |
| --- | --- | --- | --- |
| GET | `/api/health` | なし | 死活確認 |
| POST | `/api/auth/login` | なし | メール＋パスワードでログイン。失敗は理由を区別せず401 |
| POST | `/api/auth/refresh` | Cookie | アクセストークンの再発行とリフレッシュトークンのローテーション |
| POST | `/api/auth/logout` | Cookie | リフレッシュトークンの失効 |
| GET | `/api/auth/me` | 認証 | ログイン中の利用者 |
| GET・POST | `/api/users` | `users:manage` | 利用者の一覧・作成 |
| PATCH | `/api/users/:id` | `users:manage` | 名前・ロール・有効／無効・担当者の紐づけの変更 |
| GET | `/api/sso-providers` | `users:manage` | SSO 設定の一覧（シークレットは返さない） |
| PUT | `/api/sso-providers/:provider` | `users:manage` | SSO 設定の保存 |
| GET | `/api/appSettings` | 認証 | 全社設定値。`financials:read` が無ければ金額系のキーを返さない |
| PATCH | `/api/appSettings` | `settings:manage` | 指定したキーだけを上書き |
| GET | `/api/database/export` | `users:manage` | 全業務データを `Database` 形で返す |
| POST | `/api/database/import` | `users:manage` | 全業務データを置き換える（破壊的） |
| GET | `/api/dailyRecords` | 認証 | 担当者×期間の枠。メモは読める人にだけ返す |
| GET | `/api/dailyRecords/managed-months` | 認証 | 日次が実績を所有している担当者×月 |
| GET | `/api/dailyRecords/unclassified-summary` | 認証 | 実績になった未分類の枠の集計 |
| POST | `/api/dailyRecords` | 認証＋本人または `daily-records:proxy` | 枠の作成と月次実績の再集計 |
| PATCH・DELETE | `/api/dailyRecords/:id` | 同上 | 枠の更新・削除と再集計 |
| PUT | `/api/budgetBreakdowns/:id/monthly-actuals/:month` | `data:write` | 予算内訳の月次実績を1月分だけ書く |
| POST | `/api/budgetBreakdowns/:id/actual-records` | `data:write` | 予算内訳の実績明細の追加 |
| PATCH・DELETE | `/api/budgetBreakdowns/:id/actual-records/:recordId` | `data:write` | 実績明細の更新・削除 |
| PUT | `/api/saasContracts/:id/monthly-actuals/:month` | `data:write` | SaaS 契約の月次実績を1月分だけ書く |
| GET | `/api/externalToolConnections` | `data:write` | 外部ツール接続の一覧（トークンは返さない） |
| POST | `/api/externalToolConnections` | `users:manage` | 接続の作成 |
| PATCH・DELETE | `/api/externalToolConnections/:id` | `users:manage` | 接続の更新・削除 |
| POST | `/api/externalToolConnections/:id/test` | `users:manage` | 接続テスト |
| GET | `/api/externalToolConnections/:id/metadata` | `users:manage` | 起票先の選択肢（プロジェクト・種別など）の取得 |
| POST | `/api/taskCreation/execute` | `data:write` | WBS タスクの API 起票（IF-03） |
| POST | `/api/webhooks/tasks/:source` | URL シークレット | 完了同期の受信（IF-04） |
| GET・POST | `/api/notificationChannels` | `users:manage` | 通知チャンネルの一覧・作成 |
| PATCH・DELETE | `/api/notificationChannels/:id` | `users:manage` | 通知チャンネルの更新・削除 |
| POST | `/api/notificationChannels/:id/test` | `users:manage` | テスト送信 |
| POST | `/api/notifications/digest/send` | `users:manage` | 日次ダイジェストの手動送信 |
| GET | `/api/notificationLogs` | `users:manage` | 送信ログ |
| GET・POST | `/api/apiKeys` | `users:manage` | API キーの一覧・発行（平文は発行時だけ返す） |
| PATCH・DELETE | `/api/apiKeys/:id` | `users:manage` | API キーの更新・削除 |
| GET | `/api/auditLogs` | `users:manage` | 監査証跡の検索 |
| GET | `/api/auditLogs/entities` | `users:manage` | ログのあるエンティティ名の一覧 |
| GET | `/api/auditLogs/stats` | `users:manage` | 総件数と最古の記録日時 |
| DELETE | `/api/auditLogs` | `users:manage` | 保持日数を過ぎたログの一括削除 |

### IF-02 公開 API v1

| 項目 | 内容 |
| --- | --- |
| 正本 | `server/openapi/v1.yaml`（OpenAPI、`info.version` 1.0.0）。実装は `server/src/routes/v1.ts` |
| 方向 | 外部システム → サーバー。すべて GET（読み取り専用） |
| 認証 | API キー。`X-Api-Key: rpk_...`（`Authorization: Bearer rpk_...` も受け付ける）。キーは `rpk_`＋32バイトの16進。DB には SHA-256 ハッシュだけを保存（`server/src/auth/api-key.ts`） |
| キーの管理 | `/api/apiKeys`（`users:manage`）。画面は `/admin/api-keys` |
| エラー | 401（キーなし・不明・無効化済み）、400（`month` などの形式不正）、404（案件なし）。`/api/v1/openapi.yaml` だけは認証なしで取得できる |
| 再試行 | サーバー側の仕組みは無い（相手側の実装に任せる） |
| 前処理 | 認証の後、日次の作業記録を月次実績へ追いつかせてから集計する（失敗しても応答は返す） |
| 集計ロジック | 画面・CSV と同じ `src/shared/utils/` の純関数を使う |

| メソッド | パス | 概要 | OpenAPI に記載 |
| --- | --- | --- | :-: |
| GET | `/api/v1/billing` | 請求データ（請求マイルストン×案件） | ○ |
| GET | `/api/v1/project-finance` | 案件別収支 | ○ |
| GET | `/api/v1/statements/partner-payment` | 協力会社への支払明細（`month`・`mode`） | ○ |
| GET | `/api/v1/statements/client` | 発注元向け明細（`month`・`mode`） | ○ |
| GET | `/api/v1/projects` | プロジェクト一覧 | ○ |
| GET | `/api/v1/projects/{id}` | プロジェクト詳細（タスクツリー・スケジュール込み） | ○ |
| GET | `/api/v1/projects/{id}/evm` | EVM（PV／EV／AC の週次系列） | ○ |
| GET | `/api/v1/alerts` | アラート一覧 | ○ |
| GET | `/api/v1/openapi.yaml` | 仕様書そのもの（認証不要。`preHandler` を付けていない） | — |

応答の項目は `v1.yaml` の `components.schemas` を参照。

### IF-03 外部ツールへの API 起票

| 項目 | 内容 | 正本 |
| --- | --- | --- |
| 対象ツール | Backlog・Jira・Asana・GitHub（Cloud 版のみ） | `server/src/external-tools/config.ts` |
| 方向・プロトコル | サーバー → 各ツールの REST API（HTTPS） | `server/src/external-tools/client.ts` |
| 宛先の制限 | `baseUrl` は https 必須＋ホスト許可リスト（Backlog: `.backlog.jp`／`.backlog.com`／`.backlogtool.com`、Jira: `.atlassian.net`）。Asana と GitHub は固定ホスト | `config.ts` |
| 認証 | Backlog: `Backlog-API-Key` ヘッダ／Jira: Basic（メール＋API トークン）／Asana・GitHub: Bearer。トークンは URL に載せない | `config.ts` |
| トークンの保存 | AES-256-GCM で暗号化（鍵は `SSO_ENCRYPTION_KEY`）。API の応答には「設定済みか」だけを返す | `server/src/auth/crypto.ts` |
| 送信形式 | JSON。Backlog だけ form-urlencoded | `client.ts`・`payload.ts` |
| タイムアウト | 10秒 | `client.ts` |
| 件数・速度 | 1リクエスト50件まで。1件ずつ順に送り、間を1秒空ける | `server/src/routes/task-creation.ts` |
| エラー時 | 例外を投げず、結果を `created`／`skipped`／`failed` に分けて返す。失敗した件は外部 ID を覚えないので、再実行すると未起票分だけが対象になる | 同上 |
| 再試行 | 自動再試行なし（利用者が再実行する） | 同上 |
| 冪等性 | 外部 API に冪等キーが無い。起票成功の直後に1件ずつ外部 ID を保存して二重起票の窓を小さくしている | 同上 |
| 記録 | `task_sync_logs` へ `channel: 'api'` で追記 | 同上 |

件名は連携 CSV と同じ `[コード] タスク名`。完了同期（IF-04・IF-07）はこのコードで突合する。

### IF-04 完了同期の Webhook 受信

| 項目 | 内容 |
| --- | --- |
| エンドポイント | `POST /api/webhooks/tasks/:source?secret=<値>`。`source` は `generic`・`backlog`・`jira`・`asana`・`github` |
| 認証 | URL のクエリ `secret` を `TASK_WEBHOOK_SECRET` と定数時間で比較（`timingSafeEqual`）。**ペイロードの HMAC 署名は検証していない** |
| 無効化 | `TASK_WEBHOOK_SECRET` が未設定なら全リクエストが401 |
| 突合の順 | ①学習済みの外部 ID ②件名の `[コード]` またはコードそのもの ③タスク名の完全一致（リーフのみ） |
| 冪等性 | 同じイベントの再送は「変化なし」になり、ログも増えない |
| 記録 | 変化または skip があれば `task_sync_logs` へ `channel: 'webhook'` で追記 |

応答ステータス:

| ステータス | 条件 |
| --- | --- |
| 200 | 完了・再開を反映した、または変化なしを確認した。Asana のハンドシェイク（`X-Hook-Secret` をそのまま返す） |
| 202 | 解釈できない・対象外・突合できない（4xx を返すと相手が再送や自動無効化をするため） |
| 401 | シークレット不一致・未設定 |
| 404 | 未知の `source` |

ツール別の完了判定（`server/src/routes/webhooks.ts`）:

| ツール | 判定 |
| --- | --- |
| Backlog | イベント種別 1・2・14。`content.changes[]` の status 変更（無ければ `content.status.name`）が完了の状態名に一致。状態名は `TASK_WEBHOOK_BACKLOG_DONE_STATUSES`（既定「完了」） |
| Jira | `fields.status.statusCategory.key === 'done'`。完了日は `fields.resolutiondate` |
| GitHub | `X-GitHub-Event: issues` の close／reopen。`ping` は202。外部 ID は `owner/repo#番号` |
| Asana | イベントにタスクの詳細が無いため、受信後に Asana API へ取りに行く（`ASANA_ACCESS_TOKEN` が必要。未設定なら無効） |
| generic | 本ツールが定める JSON 形式 |

### IF-05 通知

| 項目 | 内容 | 正本 |
| --- | --- | --- |
| 送信先 | `slack`・`teams`・`google_chat`・`discord`・`chatwork`・`generic` | `server/src/notifications/message.ts` |
| 方向・プロトコル | サーバー → 各サービス（HTTPS POST） | `sender.ts` |
| 認証 | Webhook URL、または API トークン＋ルーム ID。どちらも AES-256-GCM で暗号化して保存し、API の応答には返さない | `server/src/routes/notifications.ts` |
| 契機 | 即時: 月次締め・解除、変更管理の承認・却下／日次ダイジェスト: `NOTIFY_DIGEST_TIME`（HH:MM、サーバーのローカル時刻。未設定ならスケジューラ無効）／手動送信・テスト送信 | `events.ts`・`digest.ts`・`server/src/index.ts` |
| 絞り込み | チャンネルごとの `min_severity`、`notify_events`・`notify_digest` | `schema.ts` |
| 文面 | 具体的な金額を含めない | `events.ts`・`digest.ts` |
| タイムアウト | 10秒 | `sender.ts` |
| 再試行 | 429 と 5xx のときだけ1回。429 は `Retry-After` に従う（上限60秒）、5xx は1秒後。4xx は再試行しない | `sender.ts` |
| エラー時 | 例外を外へ投げない。業務処理（締め・変更管理）の応答を失敗させない。結果は `notification_logs` に残す | `dispatch.ts` |
| 二重送信の防止 | 同じ日に成功したダイジェストのログがあるチャンネルは送らない（手動送信は除く） | `digest.ts` |

### IF-06 SSO（設定の保存のみ）

| 項目 | 内容 |
| --- | --- |
| 実装の範囲 | 接続設定の保存と参照だけ。**OIDC の認可コードフロー（`/authorize`・`/callback`）は未実装**（`server/src/routes/sso-providers.ts` のコメント） |
| 保存する項目 | `enabled`・`clientId`・`clientSecret`（書き込み専用）・`tenantId`・`redirectUri` |
| シークレット | AES-256-GCM で暗号化（`iv:authTag:ciphertext` の16進）。鍵は `SSO_ENCRYPTION_KEY`（64桁の16進） |
| 権限 | `users:manage` |
| ログイン | 現状はメール＋パスワードだけ。`password_hash` を持たない利用者はログインできない（401） |

### IF-07 CSV・JSON ファイルの入出力

すべてブラウザ内で処理する。サーバーへファイルを送るインタフェースは無い（取り込んだ結果はストア経由で通常の API へ書かれる）。

共通仕様（`src/shared/utils/csv-utils.ts`）:

| 項目 | 内容 |
| --- | --- |
| 文字コード | 出力は UTF-8 BOM 付き。入力は `File.text()` で読み、先頭の BOM を除く |
| 書式 | RFC 4180。出力の改行は CRLF。入力は CRLF／LF／CR の混在と、クォート内のカンマ・改行を受け付ける |
| 空行 | 末尾の空行と完全な空行は読み飛ばす |

| 入出力 | 名称 | 画面 | 内容 | 正本 |
| --- | --- | --- | --- | --- |
| 入力 | 実績 CSV 取込 | `/monthly-actuals` | 3ステップ（ファイル→列マッピング＋単位→突合ドライラン→適用）。人日・時間は全社設定で人月へ換算。締め済み月の行はスキップ | `src/features/actuals/components/CsvImportWizardDialog.tsx` |
| 入力 | 完了 CSV 取込 | `/wbs` | 外部ツールの CSV から完了・完了日を取り込む。3ステップ。書くのは `completed`・`completedAt` と外部 ID だけ | `src/features/projects/components/TaskSyncImportDialog.tsx`・`src/shared/utils/task-sync-core.ts` |
| 入力 | マスタ CSV 一括登録 | `/admin/data` | 担当者／案件・タスク／アサインの3種。テンプレート CSV を配り、列マッピングの段は持たない。2ステップ（ファイル→ドライラン→適用） | `src/features/admin/components/MasterCsvImportDialog.tsx`・`src/shared/utils/master-import-core.ts` |
| 出力 | 連携用 WBS エクスポート | `/wbs` | リーフタスクを `[コード] タスク名`＋親のグループ列で出力 | `src/features/projects/components/TaskSyncExportDialog.tsx` |
| 出力 | CSV レポート3帳票 | `/reports` | 案件別収支表・要員別稼働表・部門予算予実表 | `src/features/reports/components/CsvReportExport.tsx` |
| 出力 | 月次明細 CSV | `/statements` | 協力会社への支払／発注元向け | `src/features/statements/pages/StatementsPage.tsx` |
| 出力 | カスタム CSV | `/reports`・`/statements` | マッピングプロファイル（列の選択・並び・改名）を適用 | `src/shared/utils/csv-mapping-utils.ts`・`src/shared/components/CsvMappingExportDialog.tsx` |
| 入出力 | JSON エクスポート／インポート | `/admin/data` | 全データ（`Database` 形）。画面の実装は `jsonStorage`（localStorage）を直接読み書きし、postgres モードでもサーバーの `/api/database/export`・`import` は呼ばない（API はあるが画面からの呼び出しが無い） | `src/shared/components/DataExport.tsx` |

エラー時の扱い: 取込はどれも、適用の前にドライラン（突合結果と skip の理由の一覧）を見せる。突合できない行は行単位で skip し、ファイル全体は止めない。

## 未確定事項

- SSO の認可コードフロー（OIDC）は未実装。対応時期・対象テナントは実装から読み取れない。
- Webhook 受信で各ツールの署名ヘッダ（GitHub の `X-Hub-Signature-256` など）を検証する処理は見当たらない。URL シークレット以外の検証を行う方針かどうかは不明。
- レート制限（内部 API・公開 API・ログイン試行）の実装は確認できなかった（`server/package.json` にレート制限用の依存が無い）。
- 内部 API の各エンドポイントの要求・応答のデータレイアウトは本書に載せていない（Zod スキーマが正本。公開 API だけ OpenAPI がある）。
- 各インタフェースの性能目標・想定件数・可用性の目標は実装に定義が無い。
- 通知の各プロバイダ別ペイロードの細目、外部ツール別の起票項目の対応は本書で確かめていない（`message.ts`・`payload.ts` が正本）。
- クライアント側の通信タイムアウトの設定は確認していない。
- CSV の入力文字コードは `File.text()` による UTF-8 解釈だけを確認した。Shift_JIS のファイルを受け付ける処理は確認できなかった。
