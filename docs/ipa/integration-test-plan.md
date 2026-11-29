---
type: document
title: "結合テスト計画書"
description: "DataAdapterの契約テストと、実PostgreSQL（Testcontainers）に対するサーバー統合テストの対象範囲・環境・実行コマンド・観点・合格基準をまとめる。"
tags: [ipa, 基本設計, 結合テスト]
status: draft
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
    title: "src/infrastructure/adapters/__tests__/ / server/src/__tests__/integration/ / server/vitest.config.ts / server/package.json / .github/workflows/ci.yml"
  - resource: "ローカル実行結果（2026-11-29、npx vitest run src/infrastructure/adapters・server で npx vitest run src/__tests__/integration）"
    title: "テストファイル数・テストケース数の実測値"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱のIPA準拠テンプレート「結合テスト計画書」（章立ての雛形）"
  - resource: "IPA 共通フレーム2013（SLCP-JCF2013） 統合プロセス"
    title: "共通フレーム2013 統合プロセス"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:10:00Z }
---

## テスト目的・方針

共通の方針は [テスト実施方針書](test-policy.md) を参照。本書は結合テストだけを扱う。

| 項目 | 内容 |
| ---- | ---- |
| 目的 | モジュール同士・サーバーとDBをつないだときに、単体テスト（モック）では出ない不整合を検出する |
| 方針1 | 永続化の抽象 `DataAdapter` は、**同じ契約テストを全実装へ適用**して、local と postgres で振る舞いを揃える |
| 方針2 | サーバーは**実PostgreSQL**に対して検証する。モックでは検出できなかった実バグの回帰防止を兼ねる |
| 方針3 | 新しいAPIルートには統合テストを伴う（レビューで必ず確認する項目。`REVIEW.md`） |

方針2の背景は `server/src/__tests__/integration/full-stack.integration.test.ts` の冒頭コメントにある
（Drizzle のエラーの原因取り出し漏れ、numeric 列が文字列で返る、DELETE の空ボディ拒否、null と undefined の不一致など）。

## テスト対象範囲

```mermaid
flowchart LR
    subgraph client["クライアント（src/）"]
        ST[ストア] --> DA[DataAdapter]
        DA --> LJ[LocalJsonAdapter]
        DA --> PA[PostgresApiAdapter]
    end
    subgraph server["サーバー（server/）"]
        RT[Fastify ルート・認可] --> DZ[Drizzle ORM]
    end
    LJ --> LS[(localStorage)]
    PA -- HTTP --> RT
    DZ --> PG[(PostgreSQL 16)]
```

| 結合の境界 | 検証する場所 | 本書の対象 |
| ---------- | ------------ | ---------- |
| ストア → `DataAdapter`（2実装の契約） | `src/infrastructure/adapters/__tests__/` | 対象（ITa） |
| ルート・認可 → Drizzle → PostgreSQL | `server/src/__tests__/integration/` | 対象（ITa） |
| 外部ツールのWebhook受信・API起票・通知配信 → サーバー | 同上（外部側は模擬） | 対象（ITb。外部は模擬） |
| ブラウザ → APIサーバー → PostgreSQL（通し） | `e2e-postgres/` | 対象外（[システムテスト計画書](system-test-plan.md)） |
| 外部サービスの実環境 | — | 対象外（自動テストなし） |

## テスト種別

### ITa: ソフトウェア内部結合

#### DataAdapter の契約テスト

| 項目 | 内容 |
| ---- | ---- |
| 仕組み | `adapter-contract.ts` の `runAdapterContractTests(label, makeAdapter)` を各実装のテストから呼ぶ |
| 適用先 | `local-json-adapter.test.ts`（`LocalJsonAdapter`）、`postgres-api-adapter.test.ts`（`PostgresApiAdapter`） |
| 対象エンティティ | `divisions`（単純なスキーマ）で、実装に依存しない振る舞いだけを検証する |
| postgres 側の相手 | メモリ上の `fetch` フェイク（実サーバーなし）。URL・メソッド・ボディの組み立てと、401 後のトークン更新などを検証する |
| 同じ場所にあるテスト | `adapter-factory.test.ts`（モードによる実装の切り替え）、`daily-records-api.test.ts` |

#### サーバーの統合テスト

| ファイル | 対象 |
| -------- | ---- |
| `full-stack.integration.test.ts` | エンティティのCRUD、クライアント指定id、FKのカスケード、一意制約（409）、稼働率上限（400）、ロール別の権限境界（403・フィールドマスク）、全社設定、月次締めの多層防御、監査証跡、楽観ロック（412）、CORS、レスポンス圧縮、DBのエクスポート／インポート、公開API v1 |
| `daily-records.integration.test.ts` | 日次の作業記録のDB制約（CHECK・排他制約・部分unique・外部キー）、マイグレーションの重複検出、計画外作業の受け皿、担当者×月の再集計 |

テストケースの対象と反証は [テスト一覧: インフラ・サーバー](../reference/architecture/tests-infra-server.md) と
[テスト一覧: 共有レイヤー](../reference/architecture/tests-shared.md) に記録している。本書には書き写さない。

### ITb: システム間結合

外部システムとの結合は、**サーバーの統合テストの中で外部側を模擬して**検証している。実環境への疎通テストは無い。

| 連携 | 検証内容（`full-stack.integration.test.ts`） |
| ---- | ---- |
| Webhook受信 | シークレット認証、generic／backlog／jira／github／asana のペイロード正規化、外部IDの学習、冪等性 |
| API起票 | 外部IDの即時学習、冪等な再実行、行ごとの失敗、上限 |
| 通知配信 | 暗号化保存、種別フィルタ、1チャンネルの失敗が他へ波及しないこと、即時イベントと日次ダイジェスト |
| 公開API v1 | キー発行→認証→読み取り専用の集計→失効後の401、OpenAPI 仕様の配信 |

仕様は [外部連携の機能仕様](../reference/project/features-integration.md) を参照。

### 現時点のテストファイル数

2026-11-29 に数えた値。数え方は
`find src/infrastructure/adapters -type f -name '*.test.ts'` と `find server/src/__tests__/integration -type f -name '*.test.ts'`。
テストケース数は同日のローカル実行（全件パス）の結果である。

| 区分 | 場所 | テストファイル数 | テストケース数 |
| ---- | ---- | ---------------: | -------------: |
| DataAdapter（契約テストを含む） | `src/infrastructure/adapters/__tests__/` | 4（うち契約テストを適用するのは2。共通関数 `adapter-contract.ts` は別に1） | 59 |
| サーバー統合 | `server/src/__tests__/integration/` | 2 | 130 |

## テスト環境・データ

### 環境

| 項目 | DataAdapter の契約テスト | サーバーの統合テスト |
| ---- | ---- | ---- |
| テストランナー | Vitest 5.1.2（jsdom） | Vitest 5.1.2（node） |
| DB | 使わない | PostgreSQL 16（`postgres:16-alpine`）を Testcontainers で起動 |
| Docker | 不要 | **必要** |
| 補助ライブラリ | — | `@testcontainers/postgresql` 12.2.2 |
| アプリの起動 | — | テスト内で Fastify アプリを組み立て、HTTP を模擬注入して呼ぶ（ポートは開かない） |
| 環境変数 | — | コンテナ起動後に `DATABASE_URL` などを上書きしてから、アプリを動的 import する |

サーバーの統合テストで環境変数を後から上書きするのは、環境変数の検証がモジュール読み込み時に1回だけ走るため
（テスト冒頭のコメント）。

### 実行コマンド

| 目的 | コマンド |
| ---- | -------- |
| DataAdapter のテストだけ | `npx vitest run src/infrastructure/adapters` |
| クライアントの全テスト（上を含む） | `npm run test:run` |
| サーバーの統合テストだけ | `server/` で `npx vitest run src/__tests__/integration` |
| サーバーの全テスト（上を含む） | `npm --prefix server run test:run` |

### データ

| 対象 | 方針 |
| ---- | ---- |
| 契約テスト | テストごとに新しいアダプタを作る（`beforeEach`）。local 実装は `localStorage` モックが毎回空になる |
| サーバー統合 | 実行ごとに新しいコンテナを起動し、Drizzle のマイグレーション（`server/drizzle/`）を適用した空のDBから始める |
| 利用者・ロール | テスト内で admin を作り、必要なロール（manager・editor・viewer・partner）の利用者をAPI経由で用意する |
| 秘密情報 | テスト専用の固定値（JWT鍵・暗号鍵・Webhookシークレット）。実際の値は使わない |
| 外部サービス | 実環境へは接続しない |

## テスト実施スケジュール

工程としての日程は定義されていない。次の時点で自動実行される。

| 時点 | 実行されるもの | 出どころ |
| ---- | -------------- | -------- |
| push 前 | クライアントの全テスト（契約テストを含む） | `.husky/pre-push` |
| PR・main への push | `ci` の `client` ジョブ（契約テスト）、`server` ジョブ（統合テスト。ubuntu-latest 同梱のDockerで `postgres:16` を起動） | `.github/workflows/ci.yml` |

サーバーの統合テストは push 前のフックでは走らない（フックはクライアント側だけ）。

## 合格基準・品質目標

| 基準 | 値 | 出どころ |
| ---- | -- | -------- |
| テスト失敗数 | 0件（全件パス） | `.agents/quality-gates.md` |
| CI | `client`・`server` ジョブが成功（main の必須チェック） | ブランチ保護 |
| 新しいAPIルート | 統合テストがある | `REVIEW.md` |
| 新しい `DataAdapter` 実装 | 契約テストを適用する | `adapter-contract.ts` の設計 |
| バグ密度・残存バグ上限 | 未定義 | — |
| 結合テストのカバレッジ目標 | 未定義（サーバーにカバレッジ設定が無い） | `server/vitest.config.ts` |

### 開始基準

- 単体テストが通っている（[単体テスト計画書](unit-test-plan.md)）
- `npm ci` をリポジトリ直下と `server/` の両方で済ませている（サーバーの型検査は `src/shared` も対象にするため。`ci.yml` のコメント）
- Docker が起動している（サーバーの統合テスト）
- スキーマを変えた場合は、マイグレーションを生成している（`npm --prefix server run db:generate`）

### 終了基準

- 上の合格基準を満たす
- 追加・変更したテストを、該当するテスト一覧へ1行で追記している
- 実行コマンドと結果（pass/fail 件数）を報告に添えている（`AGENTS.md`）

## リスクと対策

実装とドキュメントに記録されているものだけを示す。

| リスク | 対策 | 出どころ |
| ------ | ---- | -------- |
| モックの単体テストは通るが、実DBでは失敗する | 実PostgreSQLの統合テストで固定する | 統合テストの冒頭コメント、[開発パターン集](../development-patterns.md) §10 |
| local と postgres で永続化の振る舞いがずれる | 共通の契約テストを両実装へ適用する | `adapter-contract.ts` |
| 楽観的更新で「一瞬表示されて戻る」 | アダプタ層のスキーマ検証による reject を疑う | [開発パターン集](../development-patterns.md) §10 |
| Docker が無い環境ではサーバーの統合テストが走らない | CI の `server` ジョブで必ず実行する（main の必須チェック） | `.github/workflows/ci.yml` |
| `PostgresApiAdapter` の契約テストは `fetch` フェイクが相手で、実サーバーとの差が残る | 実サーバーとの通しは postgresモードのE2Eで検証する（ただしCIでは実行していない） | [システムテスト計画書](system-test-plan.md) |
| サーバー・DB・認証まわりの既知の落とし穴 | 事例集を実装・レビュー前に読む | [サーバー・認証の問題事例](../reference/patterns/pitfalls-server-auth.md) |

## テスト体制・役割

担当者の割り当てはリポジトリから読み取れない。仕組みとしての役割分担は [テスト実施方針書](test-policy.md) の「体制・役割」を参照。

| 役割 | 担当 | 責務 |
| ---- | ---- | ---- |
| テストの作成・保守 | 未定義（実装した人またはAIエージェントが、実装と同じ変更の中で行う運用） | 統合テスト・契約テストとテスト一覧の更新 |
| 自動判定 | GitHub Actions（`ci`） | 失敗時にマージを止める |
| 承認 | 未定義 | — |

## 未確定事項

| 項目 | 状況 |
| ---- | ---- |
| バグ密度・残存バグ上限などの定量基準 | 未定義 |
| 結合テストのカバレッジ目標 | 未定義 |
| 外部サービス（Jira・Asana・Backlog・GitHub・チャットツール）の実環境との結合テスト | 自動テストなし。実施方針は未定義（`server/package.json` に手動確認用の `verify:external-tool` スクリプトはある） |
| 実施スケジュール・担当者・承認者 | リポジトリから読み取れない |
| postgresモードの通し検証をCIへ入れるか | 未定（現状は手元での実行のみ） |
| SSO など、統合テストが扱っていない経路の網羅状況 | 本書では確認していない |
