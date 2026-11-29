---
type: document
title: "Drizzle ORM スキーマ（server/src/db/schema.ts）"
description: "サーバー側Drizzle ORMスキーマ（server/src/db/schema.ts）のテーブル構成・設計原則・重要な設計判断（jsonb埋め込み・NULLS NOT DISTINCT・日次の作業記録の排他制約）と既知の制限事項。"
tags: [reference, data-model, drizzle, postgresql, server, migration]
status: stable
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T22:58:05Z }
---

> [`docs/data-model.md`](../../data-model.md) から分割した詳細リファレンス。常時ロードされないため、必要なときにこのファイルを直接Readする。

## スキーマ設計原則

- **クライアント Zod との 1:1 対応**: `src/shared/types/` の Zodスキーマとサーバー側の Drizzle pgTable がエンティティごとに対応。
  `DataAdapter.loadDatabase()` / `PostgresApiAdapter.create()` / `.update()` など全ルートで Zod バリデーションを通し、クライアント側の契約を継承。
  対応表（エンティティ名→`Database`のフィールド）は`src/infrastructure/adapters/entity-registry.ts`の`EntityMap` / `ENTITY_TO_DB_FIELD`。
- **業務エンティティ（クライアントの`EntityMap`に登録された41件）**: projects, members, divisions, sections, companies, assignments,
  assignmentNotes, assignmentSnapshots, efforts, scheduleEntries, phaseDependencies（クライアントのエンティティ名は`dependencies`）,
  techTags, techTagCategories, techTagSubCategories, divisionBudgets, budgetAdjustments, budgetBreakdowns,
  aiUsageEntries, aiUsageMemberAllocations, aiUsageProviders, saasContracts, personnelPlans, skillEvaluations,
  skillRoadmapGoals, projectProgressEntries, projectBaselines, riskEntries, orgDesignDrafts, memberPreferences,
  estimateSnapshots, changeRequests, billingMilestones, wbsTemplates, documentTemplates, scheduleSettingsEntries,
  wbsColumnSettingsEntries, monthlyActualsConfirmations, actualsImportLogs, monthlyCloseEvents, taskSyncLogs,
  csvMappingProfiles
  - estimateSnapshots・projectBaselines: `project_id`×`version`にunique制約。estimateSnapshotsの`change_request_id`はFKを張らない弱参照、`stage`/`method`はpgEnum
  - scheduleSettingsEntries・wbsColumnSettingsEntries: 案件×1レコード、`project_id`にunique制約＋cascade delete
  - projectProgressEntries: `project_id`にunique制約＋cascade delete。memberPreferences: `member_id`にunique制約＋cascade delete
  - monthlyActualsConfirmations: `month`にunique制約。monthlyCloseEventsの`month`はuniqueにしない
  - scheduleEntries: `project_id`×`phase_key`、phaseDependencies・divisionBudgets（`division_id`×`fiscal_year`）・personnelPlansにも複合unique制約
  - projects: `system_kind = 'unplanned_work'`の行に部分unique索引（`projects_unplanned_work_per_parent`）
- **日次の作業記録（postgresモード専用。`EntityMap`非登録）**: dailyRecords（枠）、dailyRecordManagedMonths（サーバー専用。日次の記録が実績キーを所有している担当者×月。主キーは`member_id`×`month`）、
  dailyRecordReconcileState（サーバー専用の単一行。`id = 1`のCHECK）。詳細は下の「重要な設計判断」4
- **認証系**: users, refreshTokens, ssoProviderConfigs（SSO接続情報の保存先。実際のOIDC認可コードフローは未実装）
- **公開API系（サーバー専用）**: apiKeys（公開API v1のAPIキー。SHA-256ハッシュのみ保存・平文は発行時に一度だけ返す・enabledで即時失効）。usersと同じくクライアントEntityMap非登録
- **users.memberId**: 業務データ上の担当者との紐づけ（`/my-tasks`の接続点）。
  **FK制約を張らない弱参照**。`ON DELETE SET NULL`で張ると`database/import`の
  `TRUNCATE members CASCADE`がusersごと巻き込んで全削除するため（PostgreSQLの仕様）。
  存在しないmemberIdはUI側が未紐づけとして扱う
- **監査系（サーバー専用）**: auditLogs（業務データの変更履歴。追記専用で、
  `crud-factory`が業務操作と同一トランザクションで記録する）。
  entity/entityId/action(create|update|delete)/actorId/actorEmail/changes(jsonb)/occurredAt。
  **entityIdにもactorIdにもFK制約を張らない**（対象レコードやユーザーが削除された後も
  証跡として残す必要があり、`ON DELETE CASCADE`で消えては監査にならないため）。
  索引は occurred_at（一覧の新しい順）と entity+entity_id（レコード指定の絞り込み）。
  usersと同じくクライアントEntityMap非登録＝localモードには存在しない
- **通知系（サーバー専用）**: notificationChannels（チャットツール通知チャンネル。webhookUrl/apiTokenはAES-256-GCM暗号化列で保存し、APIレスポンスには設定済みフラグのみ返す）, notificationLogs（送信ログ、追記・チャンネルFKカスケード削除。日次ダイジェストの同日再送防止を兼ねる）。usersと同じくクライアントEntityMap非登録＝localモードには存在しない。管理は専用ルート`/api/notificationChannels`（users:manage限定）
- **外部ツール連携系（サーバー専用）**: externalToolConnections（API起票の接続。tool=backlog/asana/jira/github、baseUrl（Backlog=スペースURL／Jira=サイトURL、Asana・GitHubはnull）、authEmail（Jiraのみ）、apiTokenEncrypted（AES-256-GCM暗号化列。APIレスポンスには設定済みフラグのみ返す）、targetConfig（jsonb。ツール別の起票先をZod discriminated unionで検証）、enabled（起票先が決まって初めてtrue））。notificationChannelsと同じくクライアントEntityMap非登録＝localモードには存在しない。管理は専用ルート`/api/externalToolConnections`（users:manage限定）、起票実行は`/api/taskCreation/execute`（data:write）
- **グローバル設定**: appSettings（単一行テーブル。`id`は既定値1の主キー。version/fiscalYear/estimatedUnitPrice/defaultCoefficient/projectCoefficients/exchangeRateHistory/workdaysPerMonth/skillReviewCycleMonths/baselineStaleThreshold/hoursPerDay/hoursPerFunctionPoint/orgLevel1Label/orgLevel2Label/summaryBudgetProgressGapThreshold/summarySpiWarningThreshold/wbsSettings/metadata/updatedAt を保持。業務定数の列はNULL＝未設定でクライアントが既定値へフォールバックする）
- **テーブル総数**: `server/src/db/schema.ts`の`pgTable`は53（業務41＋日次の作業記録3＋認証3＋公開API 1＋監査1＋通知2＋外部ツール連携1＋グローバル設定1）。マイグレーションは`server/drizzle/migrations/`

## 重要な設計判断

### 1. `DivisionBudget.initialAmount` — クライアント算出値をそのまま永続化

`initialAmount` はサーバー側で再計算**しない**。クライアント側の `budget-store.ts` の `calcAutoInitialAmount()` が
`BudgetBreakdown` + `AiUsageEntry` + `SaasContract` から算出した値をそのまま `PATCH /api/divisionBudgets/:id` で送信し、
Drizzle に INSERT/UPDATE させる。計算ロジックを1箇所（クライアント）に保つため。

### 2. `BudgetBreakdown.actualRecords` — jsonb 埋め込み（子テーブル正規化せず）

`actualRecords: BudgetBreakdownActualRecord[]` をクライアント側 Zod で配列フィールドとして定義しており、
サーバー Drizzle でも `actualRecords: jsonb('actual_records')` で埋め込むため、別テーブルに正規化しない。
Zod スキーマのエンティティマップ（`infrastructure/adapters/entity-registry.ts`）に独立エンティティとして登録していない。

### 3. AI 利用費複合ユニーク制約 — `NULLS NOT DISTINCT`

```sql
ai_usage_entries: UNIQUE (division_id, fiscal_year, month, section_id, provider_id) NULLS NOT DISTINCT
ai_usage_member_allocations: UNIQUE (division_id, fiscal_year, month, member_id, provider_id) NULLS NOT DISTINCT
```

PostgreSQL 15+ の `NULLS NOT DISTINCT` で、`section_id=null` / `provider_id=null` を「部門全体」「プロバイダ未分類」として区別し、
同一組み合わせの重複を防ぐ。従来の `UNIQUE` では null 同士は常に異なるため使えない。

### 4. 日次の作業記録 — 排他制約は手書きSQL、所有は別テーブル

- `daily_records` の「同じ担当者の枠は時間が重ならない」は**排他制約**（`daily_records_no_overlap`。`EXCLUDE USING gist`、`btree_gist`拡張）で守る。
  drizzle-kitは排他制約を表現できないため、`0033_daily_records.sql` の末尾に手書きしている
  （`db:generate`の差分には出ない。スキーマを作り直すときは手で持ち越す）。判定は「1970-01-01の0時からの分」の
  半開区間で、アプリ側の`recordsOverlap`と同じ
- 月次実績（`assignments.actual_monthly_values`）への反映は、担当者×月の**所有**を
  `daily_record_managed_months` に記録する。所有があるので、案件枠が0件へ戻ったときに日次が書いたキーだけを消せ、
  手入力しかない月には触らない
- 再集計は担当者単位の advisory lock の下で、jsonbの `||`（キーの書込み）と `-`（キーの削除）を使う。
  行を読んでから丸ごと書き戻さないので、同じ行の他の月のキーを巻き戻さない
- `note_author_user_id`・`entered_by_user_id` は弱参照（usersへFKを張らない）
- FK: `member_id`は`members`へ`ON DELETE CASCADE`、`project_id`は`projects`へ`ON DELETE SET NULL`（案件が消えても枠は残り未分類になる）
- CHECK制約: `start_minute`は0〜1425かつ15の倍数／`end_minute`は`start_minute`より大きく15の倍数で、差は44640分（31日）以下／`note`は4000文字以下。`daily_record_managed_months.month`は`YYYY-MM`（月は01〜12）
- 期間で枠を探す問い合わせは、終了日の列を持たない代わりに「開始日 ≥ 期間の初日 − 31日」（1枠の上限）を下限に付ける。
  索引 `(member_id, work_date)` で読む範囲が前後2か月ぶんに収まり、担当者の履歴が何年分あっても変わらない
- **規模の目安（実測。200人・約28万枠・ローカルのPostgres 16）**: 枠の編集1回で走る再集計（1担当者×1か月）は中央値 約2ms。
  日付が変わるときの全件の確かめ直し（締め前の全担当者×月。この例では2,400件）は約5秒で、1日1回バックグラウンドで走る。
  所要時間は「人数 × 締めていない月の数」に比例し、枠の総数には比例しない。月次締めをすると対象から外れる

## 既知の制限事項

**17個のZustandストア全てが`DataAdapter`経由へ移行完了**（2026-08-14、[データ永続化](../project/persistence.md)参照）。全ストアが`getDataAdapter()`経由でPostgreSQLモード時も実際にAPIサーバーへ
到達する。

**✅ appSettingsの既知ギャップは解消済み（P0-b）**: 全社共通の単一設定値
（`estimatedUnitPrice`/`defaultCoefficient`/`projectCoefficients`/`exchangeRateHistory`＋
P0-aで追加した業務定数3種）は、`DataAdapter.loadAppSettings()/updateAppSettings()`（専用メソッド、
EntityMap非対象のまま）と`GET/PATCH /api/appSettings`（`server/src/routes/app-settings.ts`）で
postgresモードでも読み書きされる。PATCHは**指定キーのみ**のフィールド単位パッチ（全体上書きだと
「未ロードのまま保存すると他フィールドが消える」既知の事故パターンを再現するため）で、
`settings:manage`権限（admin/manager）が必要。GETは認証のみだが、金額系フィールド
（概算単価・係数・案件別係数・為替レート）は`financials:read`を持たないロール（partner）には
キー自体を返さない。旧`persistSettingsFields`（jsonStorage全体上書き）は廃止され、
「Layoutマウント時に`loadBudgetData()`必須」という事故前提そのものが解消された。
