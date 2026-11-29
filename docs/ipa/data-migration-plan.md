---
type: document
title: "データ移行計画書"
description: "実在する移行手段（localStorage の JSON から PostgreSQL への移行 CLI、JSON エクスポート／インポート、マスタ CSV 一括登録、Drizzle マイグレーション、スナップショット）の手順・前提・検証・切り戻し。"
tags: [ipa, 移行, data-migration]
status: draft
sources:
  - resource: "リポジトリ実装（ブランチ docs/ipa-techdocs-okf・コミット 557e48d 時点）: server/src/scripts/・server/src/db/・server/src/routes/database.ts・src/infrastructure/storage/・src/shared/utils/master-import-*.ts・src/features/admin/"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱の IPA 準拠テンプレート「データ移行計画書」（章立ての雛形）"
  - resource: "IPA 共通フレーム2013（SLCP-JCF2013）"
    title: "IPA 共通フレーム2013（SLCP-JCF2013） 移行プロセス"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:07:43Z }
---

## 移行概要

既に動いている実装からリバースエンジニアリングで起こした計画書。リポジトリに実在する移行手段を、
スクリプトの実際の挙動に沿って書く。

| # | 手段 | 移行元 → 移行先 | 入口 | 実装 |
| --- | --- | --- | --- | --- |
| 1 | localStorage JSON → PostgreSQL 移行 CLI | local モードの JSON エクスポート → postgres モードの DB | `npm --prefix server run db:migrate-from-json -- --file=<パス> [--dry-run]` | `server/src/scripts/migrate-to-postgres.ts` |
| 2 | 全データの export／import API | postgres の DB ⇄ JSON | `GET /api/database/export`・`POST /api/database/import`（admin 限定） | `server/src/routes/database.ts`・`server/src/db/export-database.ts`・`import-database.ts` |
| 3 | 画面の JSON エクスポート／インポート | ブラウザの localStorage ⇄ JSON ファイル | 管理画面「データ管理」（`/admin/data`） | `src/shared/components/DataExport.tsx`・`src/infrastructure/storage/json-storage.ts` |
| 4 | マスタ CSV 一括登録 | 現行の CSV → メンバー／プロジェクト・タスク／アサイン | 管理画面「データ管理」 | `src/features/admin/components/MasterCsvImportCard.tsx`・`src/shared/utils/master-import-*.ts` |
| 5 | Drizzle マイグレーション | スキーマの版上げ | `npm --prefix server run db:migrate` | `server/src/db/migrate.ts`・`server/drizzle/migrations/`（SQL 34本） |
| 6 | スナップショット | localStorage の業務データの任意時点 | 管理画面「データ管理」 | `src/infrastructure/storage/snapshot-storage.ts`・`src/shared/components/SnapshotHistory.tsx` |
| 7 | DB ダンプ | PostgreSQL 全体 | `pg_dump`／`psql` | 手順は [セルフホスト手順](../guide/self-host.md) |

移行方式: 手段1は**一度限りの一括切替**（スクリプト冒頭コメントの「one-shot cutover」）。
段階移行・並行稼働・差分同期の仕組みは実装に無い。

### 移行対象と対象外

| 区分 | 内容 | 根拠 |
| --- | --- | --- |
| 対象 | `DatabaseSchema`（`src/shared/types/database.ts`）に含まれる業務データと `app_settings` | `import-database.ts` |
| 対象外（import で消さない・入れない） | `users`・`refreshTokens`・`ssoProviderConfigs`（認証基盤） | `import-database.ts` のコメント |
| 対象外（export に含めない） | 日次の作業記録のメモ本文。import ではメモ無しで投入される | `export-database.ts`・`import-database.ts` のコメント |
| JSON に含まれないもの | ユーザー・監査ログ等。基盤のバックアップは `pg_dump` を正とする | [セルフホスト手順](../guide/self-host.md) |

## 移行前提条件・制約

| 前提・制約 | 内容 | 根拠 |
| --- | --- | --- |
| 実行環境 | Node.js 22 以上・npm 11 以上。`DATABASE_URL` ほか必須の環境変数が揃っていること（不足は起動時に検証エラーで終了） | `server/src/env.ts` |
| スキーマが最新 | 先に `db:migrate` を適用する。本番コンテナは起動時に自動適用する | `docker/server.Dockerfile` |
| 入力ファイルの形式 | `jsonStorage.export()` の出力（`Database` 型そのもの）。`DatabaseSchema` の検証に通らないと1件も書かない | `migrate-to-postgres.ts` |
| **全置換である** | import は業務テーブルを `TRUNCATE ... CASCADE` してから再投入する。追記・マージはできない | `import-database.ts` |
| 原子性 | TRUNCATE から再投入までが1トランザクション。途中で失敗すると DB は実行前の状態に戻る | `import-database.ts`（`db.transaction`） |
| 冪等性 | 同じファイルで繰り返し実行すると同じ結果になる（全置換のため）。ただし移行後に DB 側で行った変更は消える | 同上 |
| 利用者の作り直し | ユーザーは移行されない。admin は `db:seed-admin` で作り、残りは管理画面で追加する | `server/src/scripts/create-admin.ts` |
| 権限 | API 経由の export／import は `users:manage`（admin）。CLI は DB へ直接つなぐためアプリの認可を通らない | `server/src/routes/database.ts` |
| id の扱い | クライアントが採番した id をそのまま投入する。`projects` は自己参照（`parentId`）のため、いったん `parentId=null` で全件入れてから更新する2パス | `import-database.ts` |
| local モードの容量 | localStorage の上限（一般に5MB 前後）が JSON の大きさの上限になる | [データ永続化と規模の制約](../reference/project/persistence.md) |

## 移行手順

### 手順A: local モード → postgres モード（手段1）

```mermaid
flowchart TD
  A[local モードの画面で JSON エクスポート] --> B[postgres 側を用意: DB 起動・db:migrate・db:seed-admin]
  B --> C[--dry-run で検証と件数確認]
  C -->|検証エラー| X[ファイルを直して再実行]
  C -->|件数が想定どおり| D[pg_dump で移行先を退避]
  D --> E[本実行]
  E -->|失敗| R[トランザクションがロールバック。原因を直して再実行]
  E -->|成功| F[画面と件数で検証]
```

1. local モードの管理画面「データ管理」で JSON をエクスポートする（ファイル名は `resource-manager-<年度>.json`）。
2. 移行先を用意する。開発環境は `npm run dev:postgres`、本番構成は [セルフホスト手順](../guide/self-host.md)。
3. 検証だけを行う。

   ```bash
   npm --prefix server run db:migrate-from-json -- --file=./export.json --dry-run
   ```

   Zod 検証と件数サマリー（`projects`・`members`・`assignments` など24キー）を表示し、DB へは書かない。
4. 移行先の DB を `pg_dump` で退避する（移行先に既存データがある場合は必須）。
5. 本実行する（`--dry-run` を外す）。「全business-dataを一括置換します」の警告を表示して投入する。確認の入力待ちは無い。
6. クライアントを postgres モード（`VITE_STORAGE_MODE=postgres`）で開き、移行結果を確認する。

CLI の挙動:

| 状況 | 挙動 | 終了コード |
| --- | --- | --- |
| `--file` が無い | 使い方を表示 | 1 |
| ファイルが読めない・JSON として不正 | 「移行に失敗しました」とエラーを表示 | 1 |
| `DatabaseSchema` の検証に失敗 | Zod の issue を JSON で表示。DB へは書かない | 1 |
| `--dry-run` | 件数サマリーのみ | 0 |
| 投入中に DB エラー | トランザクションがロールバックされ、エラーを表示 | 1 |
| 成功 | 「移行が完了しました」 | 0 |

件数サマリーが数えるのは24キーで、`DatabaseSchema` の全フィールドではない（一覧は `migrate-to-postgres.ts` の `entityKeys`）。
サマリーに出ないエンティティも投入はされる。

### 手順B: postgres の退避と復元（手段2・7）

| 目的 | 手段 | 注意 |
| --- | --- | --- |
| 基盤ごと退避・復元 | `pg_dump`／`psql`（[セルフホスト手順](../guide/self-host.md)） | ユーザー・監査ログ・メモ本文を含む唯一の手段 |
| 業務データだけを JSON で退避・別環境へ移す | `GET /api/database/export` → `POST /api/database/import` | admin のアクセストークンが要る。import は全置換。検証失敗は 400、成功は 204 |

画面の「データ管理」の JSON エクスポート／インポート（`DataExport.tsx`）は `jsonStorage` を直接呼ぶ実装で、
クライアントのコード中に `DataAdapter.loadDatabase()`／`importDatabase()` の呼び出し箇所は見つからなかった。
したがって **postgres モードでは、このボタンはサーバーのデータではなくブラウザ内（localStorage）のデータを読み書きする**。
postgres モードの退避には上の表の手段（`pg_dump` か `/api/database/export`）を使う。画面での挙動は実機で確かめていない（「未確定事項」参照）。

### 手順C: 現行 CSV からの初期登録（手段4）

1. 管理画面「データ管理」で、メンバー／プロジェクト・タスク／アサインのテンプレート CSV（BOM 付き・必須列は `*` 付き・サンプル行なし）をダウンロードする。
2. 記入して取り込む。取込前に「実際に登録される内容」のプレビューが出る（既存マスタは名前で表示、新しく作るものは「（新規）」）。
3. 内容を確かめて適用する。

| 挙動 | 根拠 |
| --- | --- |
| 列定義は1箇所の正本（`COLUMN_SPECS`）で、テンプレート・取込・画面の列一覧が同じ定義を見る | `src/shared/utils/master-import-core.ts` |
| ヘッダの表記ゆれ（前後の空白・必須マーク・全角英数）を吸収する。重複列は先勝ち | 同上 |
| 締め済み月へのアサイン配分は取込前の確認段階で落とす | `MasterCsvImportCard.tsx` |
| 既存データとの突合に使うストアを、画面を開いたときに読み込む（未ロードだと重複を作るため） | `src/features/admin/pages/DataManagementPage.tsx` |

列の一覧と取込の詳細は [ルーティングと管理画面](../reference/project/routing.md) を参照。

### 手順D: スキーマの版上げ（手段5）

| 項目 | 内容 |
| --- | --- |
| 生成 | `npm --prefix server run db:generate`（`drizzle-kit generate`。`server/src/db/schema.ts` → `server/drizzle/migrations/`） |
| 適用 | `npm --prefix server run db:migrate`（drizzle-orm の migrator。適用済みは飛ばす） |
| 本番 | `server` コンテナの起動コマンドが `npm run db:migrate && npm run start`。適用に失敗するとサーバーは起動しない |
| 逆方向 | ダウンマイグレーションのファイルは無い（`server/drizzle/migrations/` は連番の SQL と `meta/` のみ） |

設計原則は [Drizzle スキーマ](../reference/data-model/drizzle.md) を参照。

### 手順E: スナップショット（手段6）

localStorage の業務データ（`jsonStorage.load()` の結果）を名前（タグ）付きで別キーに保存する。最大20件で、超えると古いものから消える。
タグの重複は拒否し、容量超過を扱う（`snapshot-storage.ts`）。

- 画面（`SnapshotHistory.tsx`）にある操作は**保存・ダウンロード・削除**の3つ。画面の説明文は「あとから戻せます」だが、
  復元専用の操作は見当たらない。戻すときはダウンロードした JSON を「インポート」で読み込む経路になる（この経路は検証していない）。
- 保存先はブラウザの localStorage であり、ダウンロードしない限り端末をまたぐ退避にはならない。

## 移行品質基準

| 確認 | 手段 | 状態 |
| --- | --- | --- |
| 入力がスキーマに適合する | `--dry-run` の Zod 検証 | 実装あり |
| 件数が移行元と一致する | `--dry-run` の件数サマリー（24キー）と、移行後の `GET /api/database/export` の件数を比べる | 比較の自動化は無い |
| export → import の往復で内容が保たれる（自己参照の `parentId` を含む） | `full-stack.integration.test.ts`「database export/importが往復できる…」 | 自動テストあり |
| 往復でメモが出ず、枠・締め済み月の実績・ユーザーが変わらない | `daily-records.integration.test.ts`「エクスポートにメモが出ず、往復で枠・所有が戻り…」 | 自動テストあり |
| マスタ CSV の解釈と適用 | `src/shared/utils/__tests__/master-import-*.test.ts`・`e2e/master-csv-import.spec.ts` | 自動テストあり |
| スナップショットの保存・上限 | `src/infrastructure/storage/__tests__/snapshot-storage.test.ts` | 自動テストあり |
| 業務上の整合（金額の合計・稼働率など）の照合 | — | **未定義**（照合項目と許容差が決まっていない） |

## リハーサル計画

**未定義。** リハーサルの回数・環境・判定者は決まっていない。実装から言えるのは次の点のみ。

- `--dry-run` は本番 DB に対して安全に何度でも実行できる（書き込まない）。
- 本実行のリハーサルには本番と別の DB が要る。`docker-compose.yml` の開発用 DB か、`docker-compose.prod.yml` を別ホストで立てる。
- 所要時間の実測値は記録が無い。データ量に応じてリハーサルで測る。

## ロールバック計画

| 状況 | 切り戻し |
| --- | --- |
| 移行 CLI・import API が途中で失敗 | 何もしなくてよい。トランザクションがロールバックされ、実行前の状態が残る |
| 移行は成功したが内容に誤りがある | 手順A-4で取った `pg_dump` を `psql` で戻す（空の DB に流し込む。[セルフホスト手順](../guide/self-host.md)）。または正しい JSON で再度 import する（全置換） |
| postgres モードへの切替そのものをやめる | 移行元のブラウザの localStorage は移行 CLI で変更されない。クライアントを local モード（`VITE_STORAGE_MODE` 既定値）で使い続ける。切替後に postgres 側で入力したデータを local へ戻す手段は、`/api/database/export` の JSON を local モードの画面で取り込む経路が考えられるが**検証していない** |
| スキーマの版上げに失敗 | ダウンマイグレーションが無いため、適用前の `pg_dump` から戻し、前の版のイメージ／コードで起動する |
| マスタ CSV の取込内容に誤り | 取込の取り消し機能は見当たらない。取込前にスナップショット（local）または `pg_dump`（postgres）を取っておき、そこへ戻す |

## リスクと対策

| リスク | 対策（実装にあるもの） | 残る課題 |
| --- | --- | --- |
| import の全置換で既存データを失う | CLI は警告を表示、API は admin 限定、画面は説明文で事前のエクスポートを促す | CLI に確認の入力待ちが無い。実行前の `pg_dump` を手順で必須にする |
| 日次の作業記録のメモが JSON 経由で失われる | `pg_dump` を正とする方針が明記されている | JSON での移行・復元を選ぶとメモは戻らない |
| ユーザー・監査ログが JSON に含まれない | 同上 | 環境の引っ越しは `pg_dump` で行う |
| 検証は通るが業務的に誤ったデータ | `DatabaseSchema` の検証、往復の自動テスト | 業務上の照合項目が未定義 |
| 大きな JSON を API で import できない可能性 | CLI は HTTP を通らない | `server/src/app.ts` に `bodyLimit` の指定が無く、`docker/nginx.conf` に `client_max_body_size` の指定も無い。大きなファイルでの API import は未検証 |
| localStorage の容量上限でエクスポート元のデータが欠ける | 保存時に Zod 検証 | 上限付近の挙動は未検証 |
| スキーマの版と JSON の版の食い違い | 新フィールドは `optional` で足す規約（[データモデル](../data-model.md)） | 古い JSON を新しい版へ入れる検証の記録は無い |

## 未確定事項

- 移行の実施日・停止時間・体制・連絡経路・判定者。
- リハーサルの回数と合格条件、業務上の照合項目と許容差。
- postgres モードで管理画面の JSON エクスポート／インポートとスナップショットが何を対象にするか。実装は `jsonStorage`（localStorage）を直接読む形で、サーバーの export／import API を呼ぶクライアント側の箇所は見つからなかった。画面で動作を確かめていない。
- `POST /api/database/import` が受けられるボディの大きさ。上限の指定が実装に無いことだけを確認した。
- 移行元として想定する現行データの種類と量（Excel・他ツールなど）。CSV 一括登録が扱うのはメンバー／プロジェクト・タスク／アサインの3種のみで、予算・実績などの初期投入手段は本書の調査範囲では確認していない。
- 所要時間の見積り。実測の記録が無い。
