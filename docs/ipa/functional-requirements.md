---
type: document
title: "機能要件定義書"
description: "triplan の全ルート（src/App.tsx）と画面を持たない連携機能を機能IDつきで一覧し、画面・帳票・バッチ・外部インタフェース・データの5観点で、実装されている機能要件を整理した文書。"
tags: [ipa, 要件定義, 機能要件, requirements]
status: draft
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
    title: "src/App.tsx・src/features/・src/shared/types/auth.ts・server/src/"
  - resource: "docs/reference/project/routing.md"
    title: "ルーティング全表（画面仕様の詳細）"
  - resource: "IPA 機能要件の合意形成ガイド（画面/帳票/バッチ/外部IF/データモデル編）"
    title: "章立ての準拠元（雛形 src/shared/data/document-template-master.ts が挙げる出典）"
  - resource: "IPA 共通フレーム2013（SLCP-JCF2013） 要件定義プロセス"
    title: "工程の位置づけの準拠元"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:06:51Z }
---

> 実装からのリバースエンジニアリングで起こした。機能の**詳細仕様は書き写さず**、`docs/reference/` の該当文書へリンクする。
> 業務との対応は [業務要件定義書](business-requirements.md)、品質面は [非機能要件定義書](non-functional-requirements.md) を参照。

## 機能一覧

### 表の読み方

| 列 | 意味 |
| --- | --- |
| 機能ID | `F-<領域>-<連番>`。領域は COM（共通・俯瞰）／ORG（組織）／PRJ（案件ワークスペース）／BUD（予算）／MON（月次）／MY（マイワーク）／ADM（管理画面）／NAV（旧URLの転送）／IF（画面を持たない連携） |
| 権限 | postgres モードで**画面を開く**のに要る権限。`data:read` は全ロール（ログイン済みなら誰でも）、`financials:read` は viewer 以上、`settings:manage` は manager 以上、`users:manage` は admin のみ。編集操作には別途 `data:write`（editor 以上）が要る（サーバーの `requireEditorOrAbove`、`server/src/routes/crud-factory.ts`） |
| モード | `local`＝localStorage、`postgres`＝APIサーバー。local モードは認証が無く、権限の列は適用されない（常に許可。`RequireAuth.tsx`・`use-admin-permissions.ts`） |
| 業務機能 | [業務要件定義書](business-requirements.md) の機能No |

優先度は実装から読み取れないため列を置かない（「未確定事項」）。

### 画面を持つ機能

| 機能ID | 機能名 | 画面のパス | 概要 | 権限（postgres） | モード | 業務機能 |
| --- | --- | --- | --- | --- | --- | --- |
| F-COM-01 | ランディングページ | `/` | 製品紹介。アプリ本体への入口（`RequireAuth` の外） | 不要（未ログインで開ける） | local / postgres | — |
| F-COM-02 | ログイン | `/login` | メールアドレスとパスワードでログイン | 不要 | postgres（local では未使用） | B-15 |
| F-COM-03 | ダッシュボード | `/dashboard` | アラートセンター・EVMパネル（読み取り専用）・山積みグラフ | `data:read` | local / postgres | B-10 |
| F-COM-04 | ポートフォリオ | `/portfolio` | 全ルート案件を健全性の悪い順に一覧 | `data:read` | local / postgres | B-10 |
| F-ORG-01 | チーム管理 | `/team` | 組織階層・担当者・単価・売上予算・スキル | `data:read` | local / postgres | B-01 |
| F-ORG-02 | 組織設計の試算 | `/org-design` | 案の中で担当者を動かし、指標を現組織と比べる。本番は変えない | `data:read` | local / postgres | B-02 |
| F-PRJ-01 | 案件管理 | `/projects` | 案件ツリー。EVM・商流・リスク登録簿・見積・What-if の入口 | `data:read` | local / postgres | B-03、B-11 |
| F-PRJ-02 | プロジェクトサマリー | `/project-summary` | 1案件の健全性（決定論9ルール＋金/モノ/人/リスク/商流）。読み取り専用 | `data:read` | local / postgres | B-10 |
| F-PRJ-03 | 見積 | `/estimates` | 見積の記録・不確実性コーン・振り返り | `financials:read`（`FinancialAccessGuard`） | local / postgres | B-04 |
| F-PRJ-04 | WBS工数 | `/wbs` | WBS工数、完了チェック、計画の凍結、連携CSV、API起票 | `data:read` | local / postgres（API起票は postgres） | B-03 |
| F-PRJ-05 | WBS列設定 | `/wbs-settings/:projectId` | 案件別の工数列の設定 | `data:read` | local / postgres | B-03 |
| F-PRJ-06 | スケジュール | `/schedule` | ガントチャート | `data:read` | local / postgres | B-05 |
| F-PRJ-07 | 工程定義 | `/schedule-settings/:projectId` | 案件別の工程定義 | `data:read` | local / postgres | B-05 |
| F-PRJ-08 | アサイン管理 | `/assignment` | タスク×担当者×月の配分、体制メモ、アサインスナップショット | `data:read` | local / postgres | B-06 |
| F-BUD-01 | 予算管理 | `/budget` | 7タブ（予実ダッシュボード／部門予算／プロジェクト／その他費用／AI利用費／SaaS費用／人員計画） | `financials:read`（`FinancialAccessGuard`） | local / postgres | B-07 |
| F-MON-01 | 月次実績 | `/monthly-actuals` | 実績の確認・修正・確定、CSV取込、月次締め。金額は出さない | `data:read`（締め・解除は `governance:approve`） | local / postgres | B-08、B-09 |
| F-MON-02 | 月次明細 | `/statements` | 協力会社支払／発注元向けの明細、準委任精算、CSV出力 | `financials:read`（`FinancialAccessGuard`） | local / postgres | B-12 |
| F-MON-03 | レポート | `/reports` | CSV3帳票とカスタムCSV | `data:read` | local / postgres | B-12 |
| F-MY-01 | マイワーク（自分のアサイン） | `/my-work` | 自分のアサインを案件別・月別に俯瞰。読み取り専用・金額なし | `data:read`（担当者の紐づけが要る） | postgres | B-13 |
| F-MY-02 | 作業記録 | `/daily-records` | 時間軸へ枠を並べて予定と実績を記録。週／日／日記の表示 | `data:read`（他人の枠は `daily-records:proxy`） | postgres | B-13 |
| F-MY-03 | 自分の担当タスク | `/my-tasks` | 自分に配分のあるタスクを期日の近い順に一覧。読み取り専用・金額なし | `data:read`（担当者の紐づけが要る） | postgres | B-13 |
| F-ADM-01 | 管理画面の入口 | `/admin` | 権限に応じて `/admin/settings` か `/admin/companies` へ転送（`AdminIndexRedirect`） | `data:read` | local / postgres | B-15 |
| F-ADM-02 | 全社設定 | `/admin/settings` | 概算単価・係数・しきい値・表示などの全社設定値 | `settings:manage`（`AdminAccessGuard`） | local / postgres | B-15 |
| F-ADM-03 | データ管理 | `/admin/data` | マスタCSV一括登録、JSONエクスポート/インポート、スナップショット | `users:manage`（`AdminAccessGuard`） | local / postgres | B-15 |
| F-ADM-04 | 所属会社マスタ | `/admin/companies` | 所属会社（取引先属性・契約単価の範囲） | `data:read` | local / postgres | B-01 |
| F-ADM-05 | 技術タグ管理 | `/admin/tech-tags` | 技術タグ・カテゴリ | `data:read` | local / postgres | B-01 |
| F-ADM-06 | WBSテンプレート管理 | `/admin/wbs-templates` | WBSテンプレートの保守、ドキュメントテンプレートの紐づけ | `data:read` | local / postgres | B-03 |
| F-ADM-07 | ドキュメントテンプレート管理 | `/admin/document-templates` | IPA準拠テンプレートの保守、`.md` ダウンロード | `data:read` | local / postgres | B-03 |
| F-ADM-08 | ユーザー管理 | `/admin/users` | ユーザーの作成・ロール変更・無効化・担当者の紐づけ | admin（`RequireAuth requiredRole="admin"`） | postgres | B-15 |
| F-ADM-09 | SSO設定 | `/admin/sso-settings` | Azure AD／Google Workspace の接続設定の保存・参照（ログインのフローは未実装） | admin | postgres | B-15 |
| F-ADM-10 | 通知設定 | `/admin/notifications` | チャット通知チャンネルの管理・テスト送信・送信ログ | admin | postgres | B-14 |
| F-ADM-11 | APIキー管理 | `/admin/api-keys` | 公開API v1 のキーの発行・無効化・削除 | admin | postgres | B-14 |
| F-ADM-12 | 外部ツール接続 | `/admin/external-tools` | 起票先（Backlog／Asana／Jira／GitHub）の接続と接続テスト | admin | postgres | B-14 |
| F-ADM-13 | 監査証跡 | `/admin/audit-logs` | 業務データの変更履歴の閲覧、保持期間による削除 | admin | postgres | B-15 |
| F-NAV-01 | 旧URLの転送 | `/members`、`/companies`、`/tech-tags`、`/wbs-templates`、`/document-templates` | それぞれ `/team`、`/admin/companies`、`/admin/tech-tags`、`/admin/wbs-templates`、`/admin/document-templates` へ転送 | `data:read` | local / postgres | — |

補足:

- F-ADM-08〜13 は local モードでも `RequireAuth` が素通しするためルートとしては開く。機能は postgres のAPIに依存する（各ページのコメントと [ルーティング](../reference/project/routing.md) の記述による。local での表示内容は本書では確かめていない）。
- F-ADM-04〜07 はページ側の権限ガードを持たない。閲覧は全ロール、書き込みはサーバーの `data:write` で止まる。
- 各画面の仕様・クエリパラメータは [ルーティング](../reference/project/routing.md)、ストアの責務は [ストア一覧](../reference/project/stores.md) を参照。

### 画面を持たない機能（連携）

| 機能ID | 機能名 | エンドポイント | 概要 | 認証・権限 | モード | 業務機能 |
| --- | --- | --- | --- | --- | --- | --- |
| F-IF-01 | 公開API v1 | `GET /api/v1/*` | 請求・案件収支・明細・案件・EVM・アラートを外部から取得 | APIキー（`X-Api-Key`） | postgres | B-14 |
| F-IF-02 | 外部完了同期（Webhook） | `POST /api/webhooks/tasks/:source` | 外部ツールの完了通知を受けて WBS の完了へ反映 | URLシークレット（`TASK_WEBHOOK_SECRET`。未設定なら無効） | postgres | B-14 |
| F-IF-03 | API起票 | `POST /api/taskCreation/execute` | WBS のタスクを外部ツールへ一括起票 | JWT＋`data:write` | postgres | B-14 |
| F-IF-04 | チャット通知 | （サーバーから外部へ送信） | 業務イベントをチャットツールへ通知 | 設定は admin | postgres | B-14 |
| F-IF-05 | 日次ダイジェスト | `POST /api/notifications/digest/send`＋内蔵スケジューラ | アラートの要約を1日1回送る | 手動送信は admin | postgres | B-14 |

詳細は [外部連携](../reference/project/features-integration.md) を参照。

## 画面要件

### 画面一覧

画面IDは機能IDと同じものを使う（上表）。画面の実体は `src/App.tsx` のルート定義で、全ページを `React.lazy` で遅延ロードする。

### 画面遷移図

```mermaid
flowchart LR
  LP["/ ランディング"] --> DB
  LG["/login"] --> DB["/dashboard"]
  subgraph APP["業務画面（Layout・サイドバー）"]
    DB --> PF["/portfolio"]
    PF --> PS
    PJ["/projects"] --> PS
    subgraph WS["ワークスペース（選んだ案件を5画面で引き継ぐ）"]
      PS["/project-summary"] --- ES["/estimates"] --- WB["/wbs"] --- SC["/schedule"] --- AS["/assignment"]
    end
    WB --> WSET["/wbs-settings/:projectId"]
    SC --> SSET["/schedule-settings/:projectId"]
    TM["/team"] --- OD["/org-design"] --- BG["/budget"]
    MA["/monthly-actuals"] --- ST["/statements"] --- RP["/reports"]
    MW["/my-work"] --- DR["/daily-records"] --- MT["/my-tasks"]
  end
  APP <--> ADM["/admin/*（AdminLayout・別レイアウト）"]
```

- ワークスペースの5画面は `?projectId=xxx` で初期選択でき、共通バー（`ProjectWorkspaceBar`）のタブで行き来する。
- 管理画面は業務画面の `Layout` の外側に置く別レイアウトで、「システムに戻る」で業務画面へ戻る。
- サイドバーの構成は [ルーティング](../reference/project/routing.md)「サイドバーの構成とプロジェクトのワークスペース」を参照。

### 画面共通の要件

| 項目 | 要件 | 根拠・詳細 |
| --- | --- | --- |
| 認証ガード | postgres モードでは `/` と `/login` 以外のすべてのルートがログイン必須。未ログインは `/login` へ、権限不足は `/dashboard` へ転送 | `src/features/auth/components/RequireAuth.tsx` |
| 金額ガード | 金額専用の画面（F-PRJ-03・F-BUD-01・F-MON-02）は `FinancialAccessGuard` で中身を描画しない | [金額情報の表示制御](../reference/project/features-auth-governance.md) |
| 管理画面ガード | メニューの出し分けに加え、ページ側でも権限を確かめる（URL直打ちへの対策） | `src/features/admin/components/AdminAccessGuard.tsx` |
| ダークモード | 全画面で対応 | [デザインシステム](../reference/patterns/design-system.md) |
| 数値入力・表の金額 | 共通の `NumericInput`、金額は「万円」・固定小数点2桁 | [数値入力・UI規約](../reference/patterns/numeric-input-ui.md) |
| 楽観的更新 | 操作は即時に画面へ反映し、保存に失敗したら元へ戻してトーストで知らせる | [データ永続化](../reference/project/persistence.md) |

主要画面のレイアウトと入出力項目の一覧は、画面ごとの設計書としては存在しない（「未確定事項」）。項目の定義は「データ要件」のスキーマ文書が正本。

## 帳票要件

印刷用の帳票（PDF等）は実装されていない。帳票はすべてファイル出力である。

| 帳票ID | 帳票名 | 出力形式 | 出力タイミング | 出力元 | 権限（postgres） |
| --- | --- | --- | --- | --- | --- |
| R-01 | 案件別収支表 | CSV（UTF-8 BOM付き） | 利用者の操作時 | `/reports` | `data:read`（画面） |
| R-02 | 要員別稼働表 | CSV（UTF-8 BOM付き） | 同上 | `/reports` | 同上 |
| R-03 | 部門予算予実表 | CSV（UTF-8 BOM付き） | 同上 | `/reports` | 同上 |
| R-04 | カスタムCSV（請求データ・案件別収支） | CSV（列マッピングで並びと名前を設定） | 同上 | `/reports`、`/statements` | 画面に準じる |
| R-05 | 月次明細（協力会社への支払） | 画面＋CSV。契約単価ベース。実績モードで準委任精算 | 同上（対象月を指定） | `/statements` | `financials:read` |
| R-06 | 月次明細（発注元向け） | 画面＋CSV。見積単価ベース | 同上 | `/statements` | `financials:read` |
| R-07 | 外部ツール連携CSV | CSV | 同上 | `/wbs` | `data:read`（画面） |
| R-08 | ドキュメントテンプレート | Markdown（`.md`） | 同上 | `/admin/document-templates` | `data:read`（画面） |
| R-09 | 全データのエクスポート | JSON | 同上 | `/admin/data`（postgres は `GET /api/database/export`） | `users:manage` |
| R-10 | マスタ一括登録のテンプレート | CSV | 同上 | `/admin/data` | `users:manage` |

- R-01〜R-03 の帳票名は [ルーティング](../reference/project/routing.md) の記述による（実装は `src/features/reports/utils/report-csv.ts`。列の構成は本書では確かめていない）。
- R-01〜R-03 を金額の見えないロールが出力したときの金額列の扱いは、本書では確かめていない（「未確定事項」）。
- 列の定義・精算の計算は [EVM・商流・精算](../reference/project/features-evm-commerce.md) を参照。主要帳票のレイアウト図は存在しない。

## バッチ処理要件

外部のジョブスケジューラで動かすバッチは無い。APIサーバーのプロセス内で動く定期処理と、手で実行するコマンドがある（いずれも postgres モード）。

| バッチID | バッチ名 | 起動条件 | 処理概要 | 根拠 |
| --- | --- | --- | --- | --- |
| BT-01 | 日次ダイジェスト送信 | 環境変数 `NOTIFY_DIGEST_TIME`（`HH:MM`、サーバーのローカル時刻）を設定したときだけ、内蔵スケジューラが1日1回実行。未設定なら無効 | アラートの要約を通知チャンネルへ送る。同じ日の再送はログで防ぐ | `server/src/index.ts`、`server/src/notifications/digest.ts` |
| BT-02 | 作業記録の日付の変わり目の反映 | 60秒ごとのスケジューラ、サーバー起動時、および関係する一覧の読込時 | 計上日を過ぎた枠を実績として月次実績へ再集計する。複数プロセスでも advisory lock で1つずつ処理する | `server/src/daily-records/scheduler.ts` |
| BT-03 | DBマイグレーション | サーバーコンテナの起動時（`npm run db:migrate && npm run start`）または手動 | Drizzle のマイグレーションを適用する | `docker/server.Dockerfile` |
| BT-04 | 管理者ユーザーの作成 | 手動（`npm --prefix server run db:seed-admin`） | 最初の admin を作る | `server/src/scripts/create-admin.ts` |
| BT-05 | localStorage → PostgreSQL 移行 | 手動（`npm --prefix server run db:migrate-from-json`） | JSON エクスポートを PostgreSQL へ入れる | `server/src/scripts/migrate-to-postgres.ts` |
| BT-06 | 監査ログの保持期間による削除 | 手動（`/admin/audit-logs` の操作、`DELETE /api/auditLogs?days=`） | 保持日数（365／180／90日）より古い監査ログを一括削除し、削除したこと自体を記録する。自動実行はしない | `server/src/routes/audit-logs.ts` |

local モードにバッチは無い（すべてブラウザ内の操作）。

## 外部インタフェース要件

### 外部システム関連図

```mermaid
flowchart LR
  subgraph T["triplan（postgres モード）"]
    WEB["クライアント（ブラウザ）"] -- "/api/*（JWT）" --> API["APIサーバー（Fastify）"]
    API --> PG[("PostgreSQL")]
  end
  API -- "IF-01 起票（HTTPS）" --> PM["タスク管理ツール<br/>Backlog / Asana / Jira / GitHub"]
  PM -- "IF-02 完了通知（Webhook）" --> API
  API -- "IF-03 通知（Webhook / API）" --> CHAT["チャットツール<br/>Slack / Teams / Google Chat / Discord / Chatwork"]
  EXT["外部システム（BI・会計など）"] -- "IF-04 公開API v1（APIキー）" --> API
  WEB -- "IF-05 CSV / JSON ファイル" --- FILE["利用者の端末上のファイル"]
```

### 外部インタフェース一覧

| IF-ID | 相手システム | 方向 | データ種別 | 頻度 | 認証 | 機能ID |
| --- | --- | --- | --- | --- | --- | --- |
| IF-01 | Backlog／Asana／Jira／GitHub | 送信 | タスクの起票（接続先は https 必須・ホスト許可リストで検証） | 利用者の操作時 | 接続ごとの APIトークン（暗号化保存） | F-IF-03、F-ADM-12 |
| IF-02 | Backlog／Jira／Asana／GitHub | 受信 | タスクの完了イベント | 相手のイベント発生時 | URLシークレット（`?secret=`） | F-IF-02 |
| IF-03 | Slack／Teams／Google Chat／Discord／Chatwork | 送信 | 業務イベントの通知、日次ダイジェスト | イベント発生時、1日1回（設定時） | チャンネルごとの Webhook URL／APIトークン（暗号化保存） | F-IF-04、F-IF-05、F-ADM-10 |
| IF-04 | 任意の外部システム | 受信（参照のみ。全エンドポイントが `GET`） | `billing`、`project-finance`、`statements/partner-payment`、`statements/client`、`projects`、`projects/:id`、`projects/:id/evm`、`alerts` | 相手の都合 | APIキー（`X-Api-Key`、`Authorization: Bearer rpk_...` も可） | F-IF-01、F-ADM-11 |
| IF-05 | 利用者の端末（ファイル） | 入出力 | 実績CSVの取込、マスタCSVの一括登録、連携CSV、JSONエクスポート/インポート | 利用者の操作時 | 画面の権限に準じる | F-MON-01、F-ADM-03、F-PRJ-04 |
| IF-06 | Azure AD／Google Workspace（SSO） | — | 接続設定の保存のみ。OIDC の認可コードフロー（`/authorize`・`/callback`）は**未実装** | — | — | F-ADM-09 |

- 公開API v1 の仕様の正本は `server/openapi/v1.yaml`（`GET /api/v1/openapi.yaml` で配信）。
- IF-01〜IF-04 と IF-06 は postgres モードのみ。local モードの外部連携は IF-05（ファイル）だけ。
- 外部ツールごとの設定手順は [外部ツールの接続設定](../guide/external-tools-setup.md)、仕組みは [外部連携](../reference/project/features-integration.md) を参照。

## データ要件

### 主要エンティティ一覧・ER図（概念レベル）

エンティティの一覧は [データモデル](../data-model.md) の「エンティティ索引」、フィールド仕様は `docs/reference/data-model/` の各文書が正本。ここには概念レベルの関係だけを描く。

```mermaid
erDiagram
  Division ||--o{ Section : "課を持つ"
  Section ||--o{ Member : "所属"
  Company ||--o{ Member : "所属会社"
  Project ||--o{ Project : "親子（level 0〜5）"
  Project ||--o{ AssignmentEntry : "タスクへの配分"
  Member ||--o{ AssignmentEntry : "担当"
  Project ||--o{ EffortEntry : "WBS工数"
  Project ||--o{ ScheduleEntry : "工程の期間"
  Project ||--o{ ProjectBaseline : "計画の凍結（追記専用）"
  Project ||--o{ EstimateSnapshot : "見積の版（追記専用）"
  Project ||--o{ ChangeRequest : "変更要求"
  Project ||--o{ BillingMilestone : "請求マイルストン"
  Project ||--o{ RiskEntry : "リスク"
  Division ||--o{ DivisionBudget : "部門予算"
  Member ||--o{ DailyRecord : "作業記録（postgres のみ）"
  Member ||--o| AuthUser : "ログインユーザーとの紐づけ（memberId）"
```

| 区分 | 文書 |
| --- | --- |
| 組織・担当者・アサイン | [schemas-org-assignment](../reference/data-model/schemas-org-assignment.md) |
| スケジュール・WBS・マスタ | [schemas-schedule-wbs-master](../reference/data-model/schemas-schedule-wbs-master.md) |
| 予算 | [schemas-budget](../reference/data-model/schemas-budget.md) |
| EVM・商流・実績 | [schemas-evm-commerce-actuals](../reference/data-model/schemas-evm-commerce-actuals.md) |
| 全データ統合スキーマ | [database](../reference/data-model/database.md) |
| PostgreSQL のテーブル設計 | [drizzle](../reference/data-model/drizzle.md) |
| 検証規則 | [validation-rules](../reference/data-model/validation-rules.md) |

データの共通原則（追記専用のエンティティ、導出値を保存しない、月次キーは `"YYYY-MM"` など）は [データモデル](../data-model.md) を参照。

### データ量・増加傾向の見積もり

| 項目 | 実装・文書から読める事実 |
| --- | --- |
| local モードの上限 | 全業務データを localStorage の単一キー `resource-manager-data` に JSON で保存する。実用限界は概ね20〜30案件（3,000〜5,000タスク）（[データ永続化](../reference/project/persistence.md)） |
| スナップショット | 最大20件。超えると古いものから消す（`MAX_SNAPSHOTS = 20`、`src/infrastructure/storage/snapshot-storage.ts`） |
| postgres モードの一覧取得 | 一覧の `GET` は全行を返す（ページネーションなし）。応答を圧縮して転送量を抑える（`server/src/app.ts`） |
| 監査ログ | 変更のたびに増える。削除は保持日数を指定した手動操作のみ |
| 増加傾向の見積もり | **未定義**（導入先の案件数・要員数に依存。「未確定事項」） |

## 受入れ基準（機能要件）

合意された受入れ基準は実装から読み取れない（「未確定事項」）。現状、機能が動くことを機械的に確かめている手段は次のとおり。

| 観点 | 手段 | CI での実行 |
| --- | --- | --- |
| 型・ビルド | `npm run build`（`tsc -b`＋`vite build`）、`npm --prefix server run build` | `ci.yml`（PR・main への push） |
| 単体・結合 | `npm run test:run`、`npm --prefix server run test:run`（Testcontainers の PostgreSQL） | `ci.yml` |
| 画面（local モード） | `npm run e2e`（Playwright・Chromium） | `e2e.yml` |
| 画面（postgres モード） | `npm run e2e:postgres`（Docker が要る） | 実行しない（手動のみ。`e2e.yml` の注記） |
| 依存方向 | `npm run depcruise` | `ci.yml` |

テストの対象と反証ケースは [アーキテクチャ](../architecture.md) の「テスト構成」から辿る。

## 未確定事項

実装から読み取れなかったが、本来この文書で決めるべき事項。

- 各機能の優先度と、導入時に使う機能の範囲
- 主要画面のレイアウト図・画面入出力項目一覧（現状はコードとスキーマ文書が正本で、画面単位の設計書は無い）
- 主要帳票のレイアウト（列の並び）の確定版と、提出先ごとのカスタムCSVの定義
- CSV3帳票（R-01〜R-03）を金額の見えないロールが出力するときの扱い
- データ量の見積もり（案件数・タスク数・要員数・年あたりの増加）と、どの規模から postgres モードにするかの基準
- SSO（Azure AD／Google Workspace）でログインできるようにするか（現状は設定の保存だけで、ログインのフローは未実装）
- 外部ツール連携の採否（どのツールと、起票・完了同期・通知のどれを使うか）と、公開API v1 を使う外部システム
- 変更要求の承認・計画の凍結を manager 以上に限るか（`governance:approve` の強制は月次締めだけ確認できた）
- 管理画面のうちマスタ4画面（F-ADM-04〜07）を全ロールに見せてよいか（現状はページ側のガードなし）
- 日次ダイジェストの送信時刻、監査ログの保持日数と削除の実施者・頻度
- 機能要件の受入れ基準と、postgres モードの E2E を CI で回すかどうか
