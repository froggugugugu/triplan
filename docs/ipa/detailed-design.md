---
type: document
title: "詳細設計書"
description: "クライアントとサーバーのモジュール構成と、楽観的更新・楽観ロック・監査証跡・月次締め・日次記録の再集計・EVM・丸め・エラー処理などの共通処理方式を、正本のソースと詳細リファレンスへの索引としてまとめた設計書。"
tags: [ipa, 詳細設計, architecture, design]
status: draft
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
    title: "src/（stores・infrastructure・shared/utils）・server/src/（routes・daily-records・audit・db）・.dependency-cruiser.cjs"
  - resource: "IPA 共通フレーム2013（SLCP-JCF2013） ソフトウェア詳細設計プロセス"
    title: "章立ての出典（アプリ同梱の IPA 準拠テンプレート「詳細設計書」）"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:07:51Z }
---

## 設計概要

### 対象機能・画面

対象はアプリ全体（クライアント `src/` と、postgres モード用の API サーバー `server/`）。画面の一覧は [ルーティング](../reference/project/routing.md)、ストアの一覧は [ストア詳細](../reference/project/stores.md) を参照。

### 設計アプローチ

- この文書は**索引型**である。個々のモジュールを書き写さず、共通の処理方式ごとに「方式の要約・正本のソース・詳細リファレンス」を並べる。
- 動いている実装からのリバースエンジニアリングで作成した。章立ては、アプリ同梱の IPA 準拠テンプレート（`src/shared/data/document-template-master.ts` の「詳細設計書」）に従う。
- 実装を貫く考え方:

| 考え方 | 内容 |
| --- | --- |
| 永続化の差を1か所で吸収する | ストアは `DataAdapter` だけを呼ぶ。local／postgres の違いはアダプタの中に閉じる |
| 計算は純関数に寄せて共有する | `src/shared/utils/` の純関数を、画面・CSV・サーバー（ダイジェスト・公開 API・再集計）が同じものを使う |
| 認可の実体はサーバー | 画面の出し分けは利便性のため。権限判定は `server/src/auth/rbac.ts` |
| 導出できる値は保存しない | 月次締めの状態・有効なベースライン・リスクの重大度などは履歴から都度導出する |

## クラス/モジュール設計

### クラス図・モジュール構成図

クライアントのレイヤー（矢印は依存の向き。`.dependency-cruiser.cjs` で検査する）:

```mermaid
flowchart TD
  app["App.tsx / main.tsx（ルーティング・アダプタの配線）"]
  features["features/*（機能別の pages・components・utils）"]
  stores["stores/（Zustand ストア）"]
  shared["shared/（components・hooks・types・utils・data）"]
  infra["infrastructure/（adapters・storage・validation）"]
  lib["lib/（cn ヘルパー）"]

  app --> features
  features --> stores
  features --> shared
  features --> infra
  features --> lib
  stores --> infra
  stores --> shared
  shared --> stores
  shared --> infra
  infra --> shared
  shared --> lib
```

`shared/`（ストアを直接参照する Container コンポーネントやフック）から `stores/`・`infrastructure/` への import も実在する。禁止されているのは下表の向きだけである。

禁止される依存（クライアント）:

| ルール名 | 内容 |
| --- | --- |
| `no-cross-feature-imports` | features 同士の直接依存 |
| `no-shared-to-features` | shared → features |
| `no-infrastructure-to-features` | infrastructure → features |
| `no-stores-to-features` | stores → features |
| `no-lib-to-app-layers` | lib → features／shared／stores／infrastructure |
| `no-circular` | 循環依存 |

サーバーのモジュール:

```mermaid
flowchart TD
  index["index.ts（listen・スケジューラ起動）"]
  appf["app.ts（buildApp: CORS・圧縮・認証・ルート登録）"]
  routes["routes/（crud-factory・entities/*・個別ルート）"]
  auth["auth/（JWT・RBAC・API キー・暗号化）"]
  audit["audit/（差分抽出・記録）"]
  daily["daily-records/（再集計・契機・スケジューラ）"]
  notif["notifications/（文面・送信・ダイジェスト）"]
  ext["external-tools/（接続設定・HTTP・ペイロード）"]
  dbm["db/（schema・client・closed-months・export / import）"]
  sharedsrv["../src/shared/types・utils（クライアントと共有）"]

  index --> appf
  appf --> routes
  appf --> auth
  routes --> auth
  routes --> audit
  routes --> daily
  routes --> notif
  routes --> ext
  routes --> dbm
  daily --> dbm
  daily --> audit
  daily --> auth
  notif --> dbm
  notif --> daily
  notif --> auth
  ext --> auth
  ext --> dbm
  audit --> dbm
  auth --> dbm
  dbm --> daily
  routes --> sharedsrv
  daily --> sharedsrv
  notif --> sharedsrv
  ext --> sharedsrv
  dbm --> sharedsrv
```

サーバーは `../src/shared/types` と `../src/shared/utils` 以外の `src/` へ依存できない（`server/.dependency-cruiser.cjs` の `server-no-access-to-src-non-shared`）。矢印は import 文をディレクトリ単位で集計したもの（`env.ts` と `scripts/` は省いた）。`db/` → `daily-records/` は、エクスポートの前に月次実績を追いつかせるための参照。

### クラス定義一覧

クラスではなくモジュール単位で示す。配下の全ファイルの役割は [features A](../reference/architecture/directory-features-a.md)・[features B](../reference/architecture/directory-features-b.md)・[shared ほか](../reference/architecture/directory-shared.md)・[server](../reference/architecture/server.md) を参照。

| モジュール | 役割 | 場所 |
| --- | --- | --- |
| `DataAdapter` | ストレージ実装の境界（`list`・`create`・`update`・`remove`・`bulkUpdate`・設定値・丸ごと入出力） | `src/infrastructure/adapters/data-adapter.ts` |
| `LocalJsonAdapter` | local モードの実装。`jsonStorage` 経由で localStorage を読み書き | `src/infrastructure/adapters/local-json-adapter.ts` |
| `PostgresApiAdapter` | postgres モードの実装。API サーバーへ fetch | `src/infrastructure/adapters/postgres-api-adapter.ts` |
| `getDataAdapter` | `VITE_STORAGE_MODE` を見てアダプタを1つ選ぶ | `src/infrastructure/adapters/adapter-factory.ts` |
| `EntityMap` | アダプタが扱うエンティティ名と型の対応 | `src/infrastructure/adapters/entity-registry.ts` |
| `createAuthenticatedFetcher` | 認証つき fetch。401 で1回だけ再認証して再送 | `src/infrastructure/adapters/authenticated-fetch.ts` |
| `DailyRecordsApi` | 日次の作業記録の通信口（postgres モードだけ） | `src/infrastructure/adapters/daily-records-api.ts` |
| 各ストア | 業務データの状態と操作（楽観的更新） | `src/stores/*-store.ts` |
| `reloadAllStores` | 永続化データを一括で差し替えた後の全ストア再読込 | `src/stores/reload-all-stores.ts` |
| `registerCrudRoutes` | 1エンティティ分の汎用 CRUD ルートを登録 | `server/src/routes/crud-factory.ts` |
| `requirePermission` | 権限を要求する preHandler | `server/src/auth/rbac.ts` |
| `recordAudit`・`diffChangedFields` | 監査証跡の記録と差分抽出 | `server/src/audit/record.ts`・`diff.ts` |
| `getClosedMonths` | 締め済み月の導出 | `server/src/db/closed-months.ts` |
| `reconcileMemberMonth` | 担当者×月の再集計 | `server/src/daily-records/reconcile.ts` |

### 個別クラス/メソッド設計

メソッド単位の表は作らない（未確定事項を参照）。汎用 CRUD ルートのフックだけを示す。個別の業務ルールは、ファクトリではなく呼び出し側（`server/src/routes/entities/`）がフックで足す。

| フック | 呼ばれる時点 | 使われ方の例 |
| --- | --- | --- |
| `beforeCreate`・`beforeUpdate`・`beforeDelete` | 検証後・DB 操作前 | 締め済み月のガード、稼働率上限。`CrudValidationError` を投げると400 |
| `afterCreate`・`afterUpdate`・`afterDelete` | DB 操作の成功後 | 通知、計画変更後の再集計 |
| `beforeList` | 一覧の読込前 | 日次の作業記録を月次実績へ追いつかせる |
| `filterRows` | 一覧の応答前 | 行レベルの閲覧制御（担当者の希望） |
| `redactRow` | 一覧の応答前 | `financials:read` の無いロールへ金額フィールドを返さない |
| `normalizeRow` | 全経路の応答前 | DB の NULL を、クライアントの Zod が受ける `undefined` へ変換 |

## 処理フロー（複雑な処理）

共通の処理方式の索引。各方式の詳細は右端のリファレンスへ。

| 方式 | 要約 | 正本のソース | 詳細 |
| --- | --- | --- | --- |
| DataAdapter | ストアは `getDataAdapter()` の4メソッド＋`bulkUpdate` だけで永続化する。モードは起動時に1回決まる | `src/infrastructure/adapters/` | [データ永続化](../reference/project/persistence.md) |
| 楽観的更新とロールバック | クライアント生成の id で即時に state へ反映 → アダプタを呼ぶ → 成功したらサーバーが確定した行で置き換え、失敗したら更新前の state へ戻してトースト | `src/stores/*-store.ts`（例: `projects-store.ts` の `updateProject`） | [ストア・永続化の落とし穴](../reference/patterns/pitfalls-stores-persistence.md) |
| 楽観ロック | 更新時に、画面が見ていた `updatedAt` を `X-Expected-Updated-At` で送る。サーバーは UPDATE の WHERE へ条件を畳み込み、食い違えば412。ミリ秒へ丸めて比べる。ヘッダが無ければ検証しない | `server/src/routes/crud-factory.ts`・`src/infrastructure/adapters/postgres-api-adapter.ts` | [認証・ガバナンス](../reference/project/features-auth-governance.md) |
| 監査証跡 | 作成・更新・削除と同じトランザクションで `audit_logs` へ追記する。更新は実際に変わったフィールドの差分だけ、削除は行全体、作成は `null`。値が変わらない更新はログを増やさない | `server/src/audit/`・`crud-factory.ts` | 同上 |
| 月次締めの3層ガード | 締め状態は `monthly_close_events` の月ごとの最新イベントから導出する。①UI が入力を止める ②ストアが通信前に止めて知らせる ③サーバーの `beforeCreate`／`beforeUpdate`／`beforeDelete` が400で拒否する | ①`src/features/assignment/components/AssignmentTreeGrid.tsx` ほか ②`src/stores/assignment-store.ts`・`actuals-store.ts` ③`server/src/routes/entities/assignments.ts`・`server/src/db/closed-months.ts` | [バリデーションルール](../reference/data-model/validation-rules.md) |
| 日次記録→月次実績の再集計 | 計上日の翌日0時に枠が実績になる。担当者×月を単位に、案件ごとの分を人月へ換算し、計画値の比で按分して `assignments.actualMonthlyValues` へ書く。冪等。締め済み月は変えない | `server/src/daily-records/`・`src/shared/utils/daily-record-utils.ts` | [EVM・商流・実績のスキーマ](../reference/data-model/schemas-evm-commerce-actuals.md) |
| EVM の算出 | PV: ベースラインの月次計画コストを BAC へスケール（未凍結ならスケジュール期間の均等按分）／EV: 進捗率×予算総額（週次の手入力を優先、無ければ WBS 完了チェックの工数加重）／AC: 月次アサイン率×単価（契約単価を優先）を月内日数按分で週次へ | `src/shared/utils/evm-utils.ts`（`calcEvmSeries`） | [EVM 運用](../reference/project/features-evm-commerce.md)・[スキーマ](../reference/data-model/schemas-evm-commerce-actuals.md) |
| 丸めと数値精度 | 下の表 | — | [開発パターン集](../development-patterns.md) |
| 年度月変換 | 年度月1＝4月〜12＝3月。月次データのキーは暦月 `"YYYY-MM"` | `src/shared/types/database.ts`（`fiscalMonthToCalendarMonth` ほか） | [Database スキーマ](../reference/data-model/database.md) |
| 権限と金額の表示制御 | ロールではなく権限で判定。金額系エンティティの GET は `financials:read` を要求し、混在エンティティはフィールドをマスク | `server/src/auth/rbac.ts`・`src/shared/types/auth.ts` | [認証・ガバナンス](../reference/project/features-auth-governance.md) |

### 丸めの規則

| 対象 | 刻み | 関数 | 場所 |
| --- | --- | --- | --- |
| WBS 工数 | 0.05 | `roundToHalf`（`Math.round(value * 20) / 20`） | `src/shared/utils/effort-utils.ts` |
| アサイン配分の入力 | 0.01 | `parseAssignmentInput`・`parseAllocationInput` | `src/features/assignment/utils/assignment-utils.ts`・`src/shared/utils/allocation-input-utils.ts` |
| 工数の人月換算（人日・時間→人月） | 0.01 | `convertToManMonths` | `src/shared/utils/man-month-utils.ts` |
| 作業記録の分→人月 | 0.01 | `toManMonthsFromMinutes`（除算を1回にまとめる） | `src/shared/utils/daily-record-utils.ts` |
| 計画値の比での按分 | 0.01 | `apportionByPlan`（最大剰余法。重みは計画値×100の整数、同点は id の昇順） | 同上 |
| 金額の表示 | 小数2桁 | `manYenFormatter` | `src/shared/utils/budget-utils.ts` |

浮動小数点の比較は許容値つきで行う（例: 稼働率上限の検証。`server/src/routes/entities/assignments.ts`）。

### シーケンス図: 楽観的更新と楽観ロック

```mermaid
sequenceDiagram
  actor U as 利用者
  participant S as ストア
  participant A as PostgresApiAdapter
  participant R as crud-factory（PATCH）
  participant D as PostgreSQL

  U->>S: 編集
  S->>S: 更新前の state を控え、即時に反映
  S->>A: update(entity, id, patch, expectedUpdatedAt)
  A->>R: PATCH /api/<entity>/:id（X-Expected-Updated-At）
  R->>R: 検証・beforeUpdate（業務ルール）
  R->>D: トランザクション開始
  R->>D: UPDATE … WHERE id = ? AND updated_at = 期待値
  alt 1件更新できた
    R->>D: audit_logs へ差分を追記
    R->>D: コミット
    R-->>A: 200（確定した行）
    A-->>S: 確定した行
    S->>S: 行を確定値で置き換え（次の期待値になる）
  else 行はあるが0件更新
    R-->>A: 412
    A-->>S: ApiError(412)
    S->>S: 控えた state へ戻す
    S-->>U: 再読込を促すトースト
  end
```

local モードではアダプタが `expectedUpdatedAt` を無視する（単一利用者が前提）。

### シーケンス図: 作業記録の保存→再集計→他ストアへの反映

```mermaid
sequenceDiagram
  actor U as 利用者
  participant DS as daily-record-store
  participant API as DailyRecordsApi
  participant RT as routes/entities/daily-records.ts
  participant RC as daily-records/reconcile.ts
  participant D as PostgreSQL
  participant OS as assignment / projects / actuals ストア

  U->>DS: 枠の作成・変更・削除
  DS->>DS: 締め済み月・重なりを通信前に確かめる
  DS->>DS: 枠だけを楽観的に反映（同じ枠への操作は順番に送る）
  DS->>API: create / update / remove
  API->>RT: POST・PATCH・DELETE /api/dailyRecords
  RT->>D: トランザクション開始・担当者単位の advisory lock
  RT->>RT: 本人または代理入力の権限・締め済み月・案件・重なりを検証
  RT->>D: 枠を書く
  RT->>RC: 枠が触れる担当者×月を再集計
  RC->>D: assignments の実績・計画外作業タスク・所有の記録を更新
  RC->>D: audit_logs へ追記
  RT->>D: コミット
  RT-->>API: record・assignments・removedAssignmentIds・projects・managedMonths
  API-->>DS: 書込みの結果
  DS->>DS: 枠を確定値で置き換える
  DS->>OS: mergeServerProjects・mergeServerAssignments・applyDailyManagedChanges
  Note over DS,OS: 失敗時は枠だけを確定済みの状態へ戻す（月次実績は成功の応答でしか変えない）
```

書込み以外の再集計の契機（`server/src/daily-records/reconcile-triggers.ts`・`scheduler.ts`）:

| 契機 | 対象 |
| --- | --- |
| 日付の変わり目（60秒ごとのスケジューラ・サーバー起動時・一覧や公開 API の読込前） | 新しく実績になった枠の担当者×月と、日次が所有する全担当者×月 |
| アサインの計画値の変更 | その担当者の、日次が所有する月 |
| 月次締めの直前・解除の直後 | その月に関係する全担当者 |
| 人月換算の設定値の変更 | 日次が所有する全担当者×月 |

どの契機も担当者×月ごとに別のトランザクションで実行し、1件の失敗が他を止めない。追いつきは `daily_record_reconcile_state.reconciled_as_of` を進める形で管理し、複数プロセスでも advisory lock で1つずつになる。

### 状態遷移図: 月次締め

```mermaid
stateDiagram-v2
  [*] --> 未締め
  未締め --> 締め済み: close イベントを追記（governance:approve）
  締め済み --> 未締め: reopen イベントを追記（理由が必須）
  note right of 締め済み
    計画・実績とも変更不可
    日次の再集計も書かない
  end note
```

状態そのものは保存せず、`monthly_close_events` を `occurredAt` の昇順に並べた月ごとの末尾で決まる（クライアントの `actuals-store` とサーバーの `getClosedMonths` が同じ導出をする）。

## データベース物理設計

### テーブル定義詳細

[データベース設計書](database-design.md) に全53テーブルの一覧と制約をまとめた。列の定義は `server/src/db/schema.ts` が正本。

### インデックス定義

主キー・一意制約に伴うもの以外で、`schema.ts` が明示する索引:

| 索引 | テーブル | 列 |
| --- | --- | --- |
| `audit_logs_occurred_at_idx` | `audit_logs` | `occurred_at` |
| `audit_logs_entity_idx` | `audit_logs` | `entity`, `entity_id` |
| `daily_records_member_date_idx` | `daily_records` | `member_id`, `work_date` |
| `daily_records_project_idx` | `daily_records` | `project_id` |
| `users_member_id_unique`（部分一意） | `users` | `member_id`（`IS NOT NULL`） |
| `projects_unplanned_work_per_parent`（部分一意） | `projects` | `parent_id`（`system_kind = 'unplanned_work'`） |

`daily_records_no_overlap`（排他制約）は GiST 索引を伴う。

## エラー処理設計

### エラーコード一覧

アプリ独自のエラーコード体系は無い。HTTP ステータスと日本語のメッセージ（`{ "error": ... }`）で表す。ステータスごとの意味は [外部インタフェース設計書](external-interface-design.md) の「エラーハンドリング」を参照。

DB のエラーコードから HTTP ステータスへの対応（`withDbErrorHandling`。`server/src/routes/crud-factory.ts`）:

| PostgreSQL のコード | 意味 | HTTP | メッセージ |
| --- | --- | --- | --- |
| 23505 | 一意制約違反 | 409 | 既存のデータと重複しています |
| 23P01 | 排他制約違反 | 409 | 他の作業記録と時間が重なっています |
| 23503 | 外部キー違反（書込み） | 400 | 参照先のデータが存在しません |
| 23503 | 外部キー違反（削除） | 400 | 他のデータから参照されているため削除できません |

### 例外処理方針

| 場面 | 方針 | 正本のソース |
| --- | --- | --- |
| サーバーの入力検証 | Zod の `safeParse`。失敗は400で issues を返す。部分更新は、リクエストに無かったキーを結果から落とす（既定値で上書きしないため） | `crud-factory.ts`（`safeParsePatch`） |
| 業務ルール違反 | フックが `CrudValidationError` を投げ、ファクトリが400へ変換する | `crud-factory.ts` |
| 一括更新 | 全件を先に検証し、1トランザクションで更新する（1件でも対象が無ければ全体を戻す） | `crud-factory.ts`（`PATCH <path>/batch`） |
| 作業記録の書込み | 想定外のエラーをそのまま投げない（Drizzle のエラー文面にメモの本文が入るため）。エラーの種類だけを記録し、固定の文言で500を返す | `server/src/routes/entities/daily-records.ts` |
| 通知・外部ツール呼び出し | 例外を投げず結果オブジェクトで返す。業務処理の応答を失敗させない | `server/src/notifications/dispatch.ts`・`server/src/external-tools/client.ts` |
| 再集計の失敗 | 書込み以外の契機での失敗は、業務の書込みを取り消さずログだけ残す。次の契機と日付の変わり目の全件収束で追いつく | `server/src/daily-records/reconcile-triggers.ts` |
| 起動時の設定不備 | 環境変数を Zod で検証し、不正なら起動しない | `server/src/env.ts` |
| DB 接続の切断 | 待機中の接続のエラーを記録して続行する（プロセスを落とさない） | `server/src/db/client.ts` |
| クライアントの保存失敗 | state を更新前へ戻してトースト。412（競合）と localStorage の容量超過は文言を差し替える | `src/stores/persistence-error.ts` |
| クライアントの403 | 利用者が起こしていない読込・自動シードの403は通知しない。明示的な操作の403は通知する | 同上 |
| クライアントの401 | 1回だけリフレッシュして再送する | `src/infrastructure/adapters/authenticated-fetch.ts` |
| local モードの読込失敗 | JSON の解析または `DatabaseSchema.parse()` に失敗したときは、コンソールへ記録して空のデータベースを返す | `src/infrastructure/storage/json-storage.ts` |

サーバーに独自の `setErrorHandler` は登録されていない（`server/src/app.ts`）。フックやハンドラが捕捉しない例外は Fastify の既定の処理に従う。

過去に踏んだ問題と対策は、分野別の事例集を参照: [ストア・永続化](../reference/patterns/pitfalls-stores-persistence.md)・[サーバー・認証](../reference/patterns/pitfalls-server-auth.md)・[ドメインロジック](../reference/patterns/pitfalls-domain-design.md)・[UI・グリッド](../reference/patterns/pitfalls-ui-grid.md)。

## 未確定事項

- クラス・メソッド単位の定義表（引数・戻り値・例外）は作っていない。ソースと型定義が正本で、文書として別に維持する方針があるかは不明。
- 月次締めの「UI 層」のガードは、締め状態を参照しているファイル（`AssignmentTreeGrid.tsx`・`MonthlyActualsPage.tsx`・`CsvImportWizardDialog.tsx`・`RecordEditDialog.tsx` ほか）の存在を確かめたにとどまる。各画面でどの操作をどう止めているかの網羅は確かめていない。
- 作業記録の書込みのシーケンス図は、ルートと再集計モジュールのコメント・関数構成から起こした。トランザクション内の検証の厳密な順序は1行ずつ追っていない。
- モジュール構成図の矢印は import 文の正規表現による集計で、`npm run depcruise` を実行して違反が無いことまでは確かめていない。
- 性能目標（応答時間・同時利用者数）、ログの保存期間、障害時の復旧手順は実装に定義が無い。
- EVM の各式の細部（按分の端数処理など）は本書では要約にとどめた。`evm-utils.ts` と既存リファレンスが正本。
