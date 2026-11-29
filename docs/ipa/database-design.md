---
type: document
title: "データベース設計書"
description: "postgres モードの全53テーブル（主キー・外部キーと ON DELETE・一意制約・CHECK・排他制約）と領域別 ER 図、および local モードの保存形式を、実装から起こした設計書。"
tags: [ipa, 基本設計, データベース設計, data-model]
status: draft
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
    title: "server/src/db/schema.ts・server/drizzle/migrations/・src/shared/types/database.ts・src/infrastructure/storage/"
  - resource: "IPA 機能要件の合意形成ガイド データモデル編"
    title: "章立ての出典（アプリ同梱の IPA 準拠テンプレート「データベース設計書」）"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:07:51Z }
---

## この文書の位置づけ

- 動いている実装からのリバースエンジニアリングで作成した。正本は `server/src/db/schema.ts`（Drizzle ORM のスキーマ定義）と `server/drizzle/migrations/`（0000〜0033 の SQL）。
- 章立ては、アプリ同梱の IPA 準拠テンプレート（`src/shared/data/document-template-master.ts` の「データベース設計書」）に従う。
- 列の細目・設計判断は既存リファレンスへ渡し、ここには書き写さない。

| 知りたいこと | 参照先 |
| --- | --- |
| 列・フィールドの仕様（Zod スキーマ） | [組織・アサイン](../reference/data-model/schemas-org-assignment.md)／[スケジュール・WBS・マスタ](../reference/data-model/schemas-schedule-wbs-master.md)／[予算](../reference/data-model/schemas-budget.md)／[EVM・商流・実績](../reference/data-model/schemas-evm-commerce-actuals.md) |
| Drizzle スキーマの設計原則・既知の制限 | [Drizzle ORM スキーマ](../reference/data-model/drizzle.md) |
| バリデーションルール | [重要なバリデーションルール](../reference/data-model/validation-rules.md) |
| `Database`（JSON 永続化）の全フィールド | [Database スキーマ](../reference/data-model/database.md) |
| 2モードの永続化の仕組み | [データ永続化](../reference/project/persistence.md) |

### 保存先は2通り

| モード | 保存先 | 正本 |
| --- | --- | --- |
| `local`（既定） | ブラウザの localStorage（JSON） | `src/shared/types/database.ts` の `DatabaseSchema` |
| `postgres` | PostgreSQL（`server/` の API 経由） | `server/src/db/schema.ts` |

モードは `VITE_STORAGE_MODE` で決まる（`src/infrastructure/adapters/adapter-factory.ts`）。

## ER図（概念/論理レベル）

1枚に全テーブルを載せず、領域ごとに分ける。線のラベルは「外部キー列 / ON DELETE」。FK を張らない弱参照は図に載せない（後述「弱参照」）。

### 組織・担当者・技術タグ

```mermaid
erDiagram
  divisions ||--o{ sections : "division_id / CASCADE"
  sections ||--o{ members : "section_id / SET NULL"
  companies ||--o{ members : "company_id / SET NULL"
  members ||--o| member_preferences : "member_id / CASCADE"
  members ||--o{ skill_evaluations : "member_id / CASCADE"
  members ||--o{ skill_roadmap_goals : "member_id / CASCADE"
  tech_tag_categories ||--o{ tech_tag_sub_categories : "category_id / CASCADE"
  tech_tag_categories ||--o{ tech_tags : "category_id / RESTRICT"
  tech_tag_sub_categories ||--o{ tech_tags : "sub_category_id / SET NULL"
  tech_tags ||--o{ skill_evaluations : "tech_tag_id / CASCADE"
  tech_tags ||--o{ skill_roadmap_goals : "tech_tag_id / CASCADE"
```

### 案件・WBS・スケジュール・アサイン

`projects` は自己参照の階層ツリー（`level === 0` が案件、以降がタスク）。

```mermaid
erDiagram
  divisions ||--o{ projects : "division_id / SET NULL"
  projects ||--o{ projects : "parent_id / CASCADE"
  projects ||--o{ efforts : "project_id / CASCADE"
  projects ||--o{ assignments : "project_id・task_id / CASCADE"
  members ||--o{ assignments : "member_id / CASCADE"
  projects ||--o{ schedule_entries : "project_id / CASCADE"
  projects ||--o{ phase_dependencies : "project_id / CASCADE"
  projects ||--o| schedule_settings_entries : "project_id / CASCADE"
  projects ||--o| wbs_column_settings_entries : "project_id / CASCADE"
  projects ||--o{ assignment_notes : "project_id / CASCADE"
  projects ||--o{ assignment_snapshots : "project_id / CASCADE"
  projects ||--o{ risk_entries : "project_id / CASCADE"
```

### EVM・見積・商流・日次の作業記録

```mermaid
erDiagram
  projects ||--o| project_progress_entries : "project_id / CASCADE"
  projects ||--o{ project_baselines : "project_id / CASCADE"
  projects ||--o{ estimate_snapshots : "project_id / CASCADE"
  projects ||--o{ change_requests : "project_id / CASCADE"
  projects ||--o{ billing_milestones : "project_id / CASCADE"
  projects ||--o{ daily_records : "project_id / SET NULL"
  members ||--o{ daily_records : "member_id / CASCADE"
  members ||--o{ daily_record_managed_months : "member_id / CASCADE"
```

### 予算

```mermaid
erDiagram
  divisions ||--o{ division_budgets : "division_id / CASCADE"
  division_budgets ||--o{ budget_adjustments : "budget_id / CASCADE"
  division_budgets ||--o{ budget_breakdowns : "budget_id / CASCADE"
  projects ||--o{ budget_breakdowns : "project_id / SET NULL"
  divisions ||--o{ ai_usage_providers : "division_id / CASCADE"
  divisions ||--o{ ai_usage_entries : "division_id / CASCADE"
  sections ||--o{ ai_usage_entries : "section_id / SET NULL"
  ai_usage_providers ||--o{ ai_usage_entries : "provider_id / CASCADE"
  divisions ||--o{ ai_usage_member_allocations : "division_id / CASCADE"
  members ||--o{ ai_usage_member_allocations : "member_id / CASCADE"
  ai_usage_providers ||--o{ ai_usage_member_allocations : "provider_id / CASCADE"
  divisions ||--o{ saas_contracts : "division_id / CASCADE"
  divisions ||--o{ personnel_plans : "division_id / CASCADE"
```

### 認証・通知（サーバー専用）

```mermaid
erDiagram
  users ||--o{ refresh_tokens : "user_id / CASCADE"
  notification_channels ||--o{ notification_logs : "channel_id / CASCADE"
```

`sso_provider_configs`・`api_keys`・`external_tool_connections`・`audit_logs`・`app_settings`・`daily_record_reconcile_state` と、実績・ログ系の単独テーブルは外部キーを持たない。

## エンティティ定義一覧

`schema.ts` の `pgTable(` 53個を、定義順に漏れなく並べた。

- 主キーは、断りが無ければ `id uuid`（`defaultRandom()`）。
- 「local」列: ○＝`DatabaseSchema` の配列フィールドとして local モードにも在る／△＝`DatabaseSchema` に在るが別の形／×＝サーバー専用。

### 認証

| テーブル | 役割 | 外部キー（ON DELETE） | 一意・CHECK・排他 | local |
| --- | --- | --- | --- | --- |
| `users` | ログイン利用者・ロール。`member_id` で担当者と紐づく | なし（`member_id` は弱参照） | `email` 一意／`member_id` の部分一意（`IS NOT NULL` のとき） | × |
| `refresh_tokens` | リフレッシュトークン（ハッシュのみ保存） | `user_id`→`users`（CASCADE） | `token_hash` 一意 | × |
| `sso_provider_configs` | SSO プロバイダの接続設定（`client_secret` は暗号化） | なし | `provider` 一意 | × |

### 組織・担当者・技術タグ

| テーブル | 役割 | 外部キー（ON DELETE） | 一意・CHECK・排他 | local |
| --- | --- | --- | --- | --- |
| `divisions` | 部門 | なし | — | ○ |
| `sections` | 課 | `division_id`→`divisions`（CASCADE） | — | ○ |
| `companies` | 所属会社マスタ | なし | — | ○ |
| `tech_tag_categories` | 技術タグのカテゴリ | なし | — | ○ |
| `tech_tag_sub_categories` | 技術タグのサブカテゴリ | `category_id`→`tech_tag_categories`（CASCADE） | — | ○ |
| `tech_tags` | 技術タグ | `category_id`→`tech_tag_categories`（RESTRICT）／`sub_category_id`→`tech_tag_sub_categories`（SET NULL） | — | ○ |
| `members` | 担当者（単価履歴・契約単価履歴を含む） | `section_id`→`sections`（SET NULL）／`company_id`→`companies`（SET NULL） | — | ○ |

### 案件・WBS・スケジュール・アサイン

| テーブル | 役割 | 外部キー（ON DELETE） | 一意・CHECK・排他 | local |
| --- | --- | --- | --- | --- |
| `projects` | 案件とタスクの階層ツリー | `parent_id`→`projects`（CASCADE）／`division_id`→`divisions`（SET NULL） | `parent_id` の部分一意（`system_kind = 'unplanned_work'` のとき。計画外作業タスクは親ごとに1つ） | ○ |
| `efforts` | WBS 工数（案件×列） | `project_id`→`projects`（CASCADE） | — | ○ |
| `assignments` | タスク×担当者の月次配分（計画・実績） | `project_id`→`projects`（CASCADE）／`task_id`→`projects`（CASCADE）／`member_id`→`members`（CASCADE） | — | ○ |
| `schedule_entries` | 工程のスケジュール | `project_id`→`projects`（CASCADE） | （`project_id`, `phase_key`）一意 | ○ |
| `phase_dependencies` | 工程の依存関係 | `project_id`→`projects`（CASCADE） | （`project_id`, `from_phase_key`, `to_phase_key`）一意 | ○（`dependencies`） |
| `schedule_settings_entries` | 案件別の工程定義 | `project_id`→`projects`（CASCADE） | `project_id` 一意 | ○ |
| `wbs_column_settings_entries` | 案件別の WBS 工数列設定 | `project_id`→`projects`（CASCADE） | `project_id` 一意 | ○ |
| `wbs_templates` | WBS テンプレートのストック | なし | — | ○ |
| `document_templates` | ドキュメントテンプレートのストック | なし | — | ○ |

### 通知・監査（サーバー専用）

| テーブル | 役割 | 外部キー（ON DELETE） | 一意・CHECK・排他 | local |
| --- | --- | --- | --- | --- |
| `notification_channels` | 通知チャンネル（Webhook URL・API トークンは暗号化） | なし | — | × |
| `notification_logs` | 通知の送信ログ（追記専用） | `channel_id`→`notification_channels`（CASCADE） | — | × |
| `audit_logs` | 業務データの変更履歴（追記専用） | なし（`entity_id`・`actor_id` とも FK なし） | 索引: `occurred_at`／（`entity`, `entity_id`） | × |

### 実績・同期ログ

| テーブル | 役割 | 外部キー（ON DELETE） | 一意・CHECK・排他 | local |
| --- | --- | --- | --- | --- |
| `monthly_actuals_confirmations` | 月次実績の確定マーク（全社×月） | なし | `month` 一意 | ○ |
| `monthly_close_events` | 月次締め・解除のイベント（追記専用） | なし | —（`month` は一意にしない） | ○ |
| `task_sync_logs` | 外部完了同期・API 起票のログ（追記専用） | なし | — | ○ |
| `actuals_import_logs` | 実績 CSV の取込履歴（追記専用） | なし | — | ○ |

### 予算

| テーブル | 役割 | 外部キー（ON DELETE） | 一意・CHECK・排他 | local |
| --- | --- | --- | --- | --- |
| `division_budgets` | 部門×年度の予算 | `division_id`→`divisions`（CASCADE） | （`division_id`, `fiscal_year`）一意 | ○ |
| `budget_adjustments` | 予算変更（追記専用） | `budget_id`→`division_budgets`（CASCADE） | — | ○ |
| `budget_breakdowns` | 予算内訳 | `budget_id`→`division_budgets`（CASCADE）／`project_id`→`projects`（SET NULL） | — | ○ |
| `ai_usage_providers` | AI 利用費のプロバイダ | `division_id`→`divisions`（CASCADE） | — | ○ |
| `ai_usage_entries` | AI 利用費（月次） | `division_id`→`divisions`（CASCADE）／`section_id`→`sections`（SET NULL）／`provider_id`→`ai_usage_providers`（CASCADE） | （`division_id`, `fiscal_year`, `month`, `section_id`, `provider_id`）一意・NULLS NOT DISTINCT | ○ |
| `ai_usage_member_allocations` | AI 利用費の担当者別配賦 | `division_id`→`divisions`（CASCADE）／`member_id`→`members`（CASCADE）／`provider_id`→`ai_usage_providers`（CASCADE） | （`division_id`, `fiscal_year`, `month`, `member_id`, `provider_id`）一意・NULLS NOT DISTINCT | ○ |
| `saas_contracts` | SaaS 契約 | `division_id`→`divisions`（CASCADE） | — | ○ |
| `personnel_plans` | 人員計画（4固定区分） | `division_id`→`divisions`（CASCADE） | （`division_id`, `fiscal_year`, `category`）一意 | ○ |

### スキル・EVM・商流・設定

| テーブル | 役割 | 外部キー（ON DELETE） | 一意・CHECK・排他 | local |
| --- | --- | --- | --- | --- |
| `skill_evaluations` | スキル評価の履歴（追記専用） | `member_id`→`members`（CASCADE）／`tech_tag_id`→`tech_tags`（CASCADE） | — | ○ |
| `skill_roadmap_goals` | 成長ロードマップの目標（追記専用） | `member_id`→`members`（CASCADE）／`tech_tag_id`→`tech_tags`（CASCADE） | — | ○ |
| `project_progress_entries` | 案件の週次進捗率（EV の手入力） | `project_id`→`projects`（CASCADE） | `project_id` 一意 | ○ |
| `project_baselines` | 計画のスナップショット（PV の基準線・追記専用） | `project_id`→`projects`（CASCADE） | （`project_id`, `version`）一意 | ○ |
| `change_requests` | 変更管理 | `project_id`→`projects`（CASCADE） | — | ○ |
| `billing_milestones` | 請求マイルストン | `project_id`→`projects`（CASCADE） | — | ○ |
| `app_settings` | 全社の単一設定値（年度・概算単価・係数・為替など）。常に1行 | なし | 主キー `id integer`（既定値1） | △（`Database` 直下のフィールド） |
| `csv_mapping_profiles` | 汎用 CSV マッピングのプロファイル | なし | — | ○ |

### 連携・体制・リスク・見積・組織設計

| テーブル | 役割 | 外部キー（ON DELETE） | 一意・CHECK・排他 | local |
| --- | --- | --- | --- | --- |
| `api_keys` | 公開 API v1 のキー（SHA-256 ハッシュのみ保存） | なし | `key_hash` 一意 | × |
| `external_tool_connections` | 外部ツール接続（API トークンは暗号化） | なし | — | × |
| `assignment_notes` | 体制メモ | `project_id`→`projects`（CASCADE） | — | ○ |
| `assignment_snapshots` | アサイン表のスナップショット | `project_id`→`projects`（CASCADE） | — | ○ |
| `risk_entries` | リスク登録簿 | `project_id`→`projects`（CASCADE） | — | ○ |
| `estimate_snapshots` | 見積スナップショット（追記専用） | `project_id`→`projects`（CASCADE） | （`project_id`, `version`）一意 | ○ |
| `org_design_drafts` | 組織設計の試算の案（`teams`・`placements` は jsonb） | なし | — | ○ |
| `member_preferences` | 担当者の希望（1担当者1行） | `member_id`→`members`（CASCADE） | `member_id` 一意 | ○ |

### 日次の作業記録（postgres モード専用）

| テーブル | 役割 | 主キー | 外部キー（ON DELETE） | 一意・CHECK・排他 | local |
| --- | --- | --- | --- | --- | --- |
| `daily_records` | 作業記録の1枠（開始日＋0時からの分） | `id uuid` | `member_id`→`members`（CASCADE）／`project_id`→`projects`（SET NULL） | CHECK 3件・排他制約1件（下記）／索引: （`member_id`, `work_date`）・`project_id` | △（エクスポートにだけ含む。メモは含まない） |
| `daily_record_managed_months` | 日次の記録が実績キーを所有している担当者×月 | （`member_id`, `month`）の複合 | `member_id`→`members`（CASCADE） | CHECK: `month` が `YYYY-MM` 形式 | × |
| `daily_record_reconcile_state` | 「どの日付まで月次実績へ反映したか」。常に1行 | `id smallint` | なし | CHECK: `id = 1` | × |

### 件数の内訳

| 区分 | 件数 |
| --- | ---: |
| 汎用 CRUD ルートを持つ業務テーブル（local 列が ○） | 41 |
| `app_settings`・`daily_records`（local 列が △） | 2 |
| サーバー専用（local 列が ×） | 10 |
| 合計 | 53 |

## エンティティ定義詳細

属性（列）の一覧はここに書き写さない。`schema.ts` の定義と、冒頭の表に挙げたリファレンスを参照する。ここでは複数テーブルにまたがる制約の考え方だけをまとめる。

### 列挙型

`pgEnum` は19個: `user_role`・`auth_provider`・`sso_provider_type`・`member_contract_type`・`project_status`・`project_confidence`・`project_priority`・`dependency_type`・`budget_adjustment_type`・`budget_breakdown_category`・`saas_contract_type`・`saas_payment_cycle`・`personnel_plan_category`・`skill_level`・`skill_evaluator_type`・`risk_level`・`risk_status`・`estimate_stage`・`estimate_method`。

通知チャンネルの `provider`・`min_severity`、通知ログの `kind` などは `pgEnum` ではなく、`text` 列に Drizzle の `enum` オプション（型だけの制約）を付けている。

### 制約定義

| 種別 | 対象 | 内容 |
| --- | --- | --- |
| CHECK | `daily_records_start_minute_check` | `start_minute` は 0〜1425 で15の倍数 |
| CHECK | `daily_records_end_minute_check` | `end_minute > start_minute`、15の倍数、長さは 44640 分以下 |
| CHECK | `daily_records_note_length_check` | `note` は4000文字以下 |
| CHECK | `daily_record_managed_months_month_check` | `month` が `^\d{4}-(0[1-9]\|1[0-2])$` |
| CHECK | `daily_record_reconcile_state_singleton` | `id = 1` |
| 排他 | `daily_records_no_overlap` | 同じ `member_id` の枠は時間が重ならない（下記） |
| 部分一意 | `users_member_id_unique` | `member_id IS NOT NULL` の範囲で一意（1担当者に紐づく利用者は1人まで） |
| 部分一意 | `projects_unplanned_work_per_parent` | `system_kind = 'unplanned_work'` の範囲で `parent_id` が一意 |

排他制約は drizzle-kit が表現できないため、`server/drizzle/migrations/0033_daily_records.sql` に手書きされている（`btree_gist` 拡張を使う）。

```sql
ALTER TABLE "daily_records" ADD CONSTRAINT "daily_records_no_overlap" EXCLUDE USING gist (
  "member_id" WITH =,
  int8range(
    ("work_date" - DATE '1970-01-01')::bigint * 1440 + "start_minute",
    ("work_date" - DATE '1970-01-01')::bigint * 1440 + "end_minute"
  ) WITH &&
);
```

1970-01-01 の0時からの分へ直した半開区間 `[start, end)` で比べるため、境界が接するだけの枠は許される。

### 弱参照（FK を張らない参照）

| 列 | 理由（`schema.ts` のコメントより） |
| --- | --- |
| `users.member_id` | JSON インポートの `TRUNCATE members CASCADE` が参照元の `users` を巻き込んで全削除するため。参照整合性はアプリ側で担保する |
| `audit_logs.entity_id`・`audit_logs.actor_id` | 対象レコードや利用者が削除された後も証跡を残すため |
| `daily_records.note_author_user_id`・`entered_by_user_id` | 利用者が消えても記録を残すため |

### 追記専用テーブル

更新・削除の API を登録していないテーブル（`registerCrudRoutes` の `readOnly: true`）: `task_sync_logs`・`actuals_import_logs`・`monthly_close_events`・`budget_adjustments`・`skill_evaluations`・`skill_roadmap_goals`。

`notification_logs` と `audit_logs` も追記専用で、汎用 CRUD ルートを持たない（`audit_logs` は保持日数による一括削除だけを持つ）。

### 時刻と数値の型

- `created_at`・`updated_at` は `timestamp with time zone`（既定値 `now()`）。
- `monthly_actuals_confirmations.confirmed_at` など、クライアントが ISO 8601 文字列で検証・生成する値は `text` 列で無変換のまま往復させる（`schema.ts` のコメント）。
- 月は `text`（`"YYYY-MM"`）、日付のみの値は `date`（文字列モード）。
- 月次配分（`assignments.monthly_values` など）や履歴の配列は `jsonb`（`schema.ts` 内の `jsonb(` は38箇所）。

### マイグレーション

- 生成: `npm --prefix server run db:generate`（`server/drizzle.config.ts`。出力先は `server/drizzle/migrations/`）。
- 適用: `npm --prefix server run db:migrate`（`server/src/db/migrate.ts` が drizzle の migrator を呼ぶ）。
- 0000〜0033 の34ファイル。`CREATE TABLE` の合計は53で、`schema.ts` の `pgTable(` の数と一致する。

## local モードの保存形式

| localStorage のキー | 内容 | 読み書き |
| --- | --- | --- |
| `resource-manager-data` | 全業務データ。`DatabaseSchema` に従う1つの JSON | `src/infrastructure/storage/json-storage.ts` |
| `resource-manager-snapshots` | 全データのスナップショット履歴 | `src/infrastructure/storage/snapshot-storage.ts` |
| `resource-manager-app` | 年度・テーマなどの UI 状態（Zustand `persist`） | `src/stores/app-store.ts` |

`resource-manager-data` の構造（`src/shared/types/database.ts`）:

```text
Database
├── version / fiscalYear / metadata        … 必須
├── estimatedUnitPrice / defaultCoefficient / projectCoefficients / exchangeRateHistory
│   workdaysPerMonth / hoursPerDay / … （全社設定値。すべて optional）
├── projects[] / members[]                 … 必須の配列
└── efforts[] / assignments[] / divisions[] / … （エンティティごとの配列。すべて optional）
```

- 読込（`jsonStorage.load()`）と保存（`save()`）の両方で `DatabaseSchema.parse()` を通す。
- 新しいフィールドは `optional` で足し、利用箇所で既定値を補う（既存データのパースを壊さないため）。
- postgres モードとの対応: 配列フィールド1つ＝業務テーブル1つ（`src/infrastructure/adapters/entity-registry.ts` の `EntityMap`）。全社設定値は `app_settings` の1行に入る。
- postgres モードの全データは `GET /api/database/export` で同じ `Database` 形へ組み立てられる（`server/src/db/export-database.ts`）。インポート（`server/src/db/import-database.ts`）は業務テーブルを `TRUNCATE ... CASCADE` してから入れ直す。`users`・`refresh_tokens`・`sso_provider_configs` は対象外。
- 日次の作業記録は local モードに無い。エクスポートにはメモを除いた枠だけが入る。

## CRUD図

テンプレートは「機能×エンティティ」の表を求めるが、機能（画面）ごとの対応は実装から機械的に導出していない（未確定事項）。ここでは API が許す操作を、エンティティの種類ごとに示す。個々のルートと権限は [外部インタフェース設計書](external-interface-design.md) を参照。

| エンティティの種類 | C | R | U | D | 備考 |
| --- | :-: | :-: | :-: | :-: | --- |
| 汎用 CRUD の業務テーブル（35） | ○ | ○ | ○ | ○ | U は1件（PATCH）と一括（`/batch`）の2通り |
| 追記専用の業務テーブル（6） | ○ | ○ | — | — | `readOnly: true` |
| `app_settings` | （初回の更新で作成） | ○ | ○ | — | 指定したキーだけを上書き |
| `daily_records` | ○ | ○ | ○ | ○ | 書込みと同じトランザクションで `assignments` を再集計 |
| `users` | ○ | ○ | ○ | — | 削除ルートなし（無効化は `is_active`） |
| `sso_provider_configs` | （PUT で作成・更新） | ○ | ○ | — | |
| `notification_channels`・`external_tool_connections`・`api_keys` | ○ | ○ | ○ | ○ | |
| `notification_logs` | （送信時に追記） | ○ | — | — | |
| `audit_logs` | （業務操作と同時に追記） | ○ | — | 保持日数による一括のみ | |
| `refresh_tokens`・`daily_record_managed_months`・`daily_record_reconcile_state` | サーバー内部 | — | サーバー内部 | サーバー内部 | 直接操作する API なし（`managed-months` の参照のみあり） |

## 未確定事項

- データ量見積もり（初期件数・月次増加）は実装に定義が無い。実装に残る実測は、local モードで「約20案件×100タスクで1.9MB、50案件×200タスクで9.6MB」（`src/stores/persistence-error.ts` のコメント）と、postgres モードで「50案件×200タスクの projects 一覧が6.28MB→圧縮後0.32MB」（`server/src/app.ts` のコメント）の2点だけ。
- 機能（画面）×エンティティの CRUD マトリクスは作っていない。
- 各列の桁数・NULL 可否・既定値の一覧表は本書に載せていない（`schema.ts` が正本）。
- バックアップ・リストアの運用手順、保存期間は実装から読み取れない（`export-database.ts` のコメントに「バックアップは pg_dump を正とする」とあるのみ。監査ログは保持日数を選んで削除する API がある）。
- 物理設計上の目標値（性能・容量・索引の設計根拠）は、`audit_logs` と `daily_records` の索引定義以外に記録が無い。
- `app_settings` を1行に保つ仕組みは「主キーの既定値1」だけで、`daily_record_reconcile_state` のような CHECK は無い。2行目を防ぐ制約は確認できなかった。
