---
type: document
title: "性能・負荷テスト計画書"
description: "実装にある性能上の設計と現存する計測手段を整理し、負荷テストで測る項目の枠を示す。目標値と負荷テストの仕組みは未定義・未整備。"
tags: [ipa, 負荷試験, performance, test-plan]
status: draft
sources:
  - resource: "リポジトリ実装（ブランチ docs/ipa-techdocs-okf・コミット 557e48d 時点）: vite.config.ts・src/App.tsx・server/src/app.ts・server/src/db/client.ts・docker/nginx.conf・playwright*.config.ts"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱の IPA 準拠テンプレート「性能・負荷テスト計画書」（章立ての雛形）"
  - resource: "IPA 非機能要求グレード2018"
    title: "IPA 非機能要求グレード2018 性能・拡張性項目"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:07:43Z }
---

## 目的・スコープ

既に動いている実装からリバースエンジニアリングで起こした計画書。**性能目標値と負荷テストの仕組みは
実装に存在しない**ため、本書は (1) 実装にある性能上の設計、(2) いま使える計測手段、
(3) 実施時に測る項目の枠、の3点を示す。数値目標は書かない。

| 項目 | 内容 |
| --- | --- |
| 対象 | クライアント（初回表示・画面遷移・グリッド操作）、API サーバー（postgres モード）、PostgreSQL |
| 動作モード | local（ブラウザの localStorage のみ）と postgres（`server/` の API 経由）。性質が違うので別々に測る |
| 関連文書 | [データ永続化と規模の制約](../reference/project/persistence.md)／[セルフホスト手順](../guide/self-host.md) |

## 性能目標値（要件定義書より引用）

**未定義。** リポジトリに性能目標（応答時間・スループット・同時利用者数・データ量の上限）を定めた文書・設定は無い。
下表は実施時に埋める枠。

| 指標 | 目標値 | 根拠となる要件 |
| --- | --- | --- |
| 初回表示時間（ログイン後の最初の画面） | 未定義 | 未定義 |
| 画面遷移時間（遅延ロードされるページ） | 未定義 | 未定義 |
| 一覧 API の応答時間（p50／p95） | 未定義 | 未定義 |
| 更新 API の応答時間（p50／p95） | 未定義 | 未定義 |
| 同時利用者数 | 未定義 | 未定義 |
| データ規模（案件数・タスク数・担当者数・年度数） | 未定義 | 未定義 |
| エラー率 | 未定義 | 未定義 |

### 実装にある性能上の設計（事実）

| 設計 | 内容 | 根拠 |
| --- | --- | --- |
| ルート単位の遅延ロード | ページコンポーネントを `React.lazy` で読み込む（`src/App.tsx` に `lazy(` が36箇所） | `src/App.tsx` |
| ベンダーチャンクの分離 | `manualChunks` で `ag-grid` を `vendor-ag-grid`、`recharts`・`d3-` を `vendor-charts` へ分ける | `vite.config.ts` |
| チャンクサイズの退行検知 | `chunkSizeWarningLimit: 1000`。1000KB 超のチャンクが再び出たら退行として扱う（ビルド警告。ビルドは失敗しない） | `vite.config.ts` のコメント |
| API のレスポンス圧縮 | `@fastify/compress` を全体に適用。閾値 1024 バイト、`br`／`gzip`／`deflate` | `server/src/app.ts` |
| 一覧 API は全件返却 | `crud-factory` の GET は全行を返す（クライアントが全件を保持して横断検索・ツリー構築をするため）。ページネーションは採らず圧縮で対処 | `server/src/app.ts` のコメント |
| 監査ログの取得件数 | 既定100件・最大500件で打ち切る | `server/src/routes/audit-logs.ts` |
| 静的配信の圧縮とキャッシュ | nginx の gzip（1024 バイト以上）。`/assets/` は `max-age=31536000, immutable` | `docker/nginx.conf` |
| API 中継のタイムアウト | `proxy_read_timeout 60s` | `docker/nginx.conf` |
| DB 接続プール | `pg` の `Pool` を接続文字列だけで生成（プール上限などは指定していない＝ライブラリの既定値） | `server/src/db/client.ts` |
| グリッド | AG Grid を使用。`ProjectTreeGrid` は `rowBuffer={10}`、`domLayout` は行数が20以下なら `autoHeight`、超えると `normal`（`AssignmentTreeGrid` も `autoHeight`／`normal` を切り替える）。`MonthlyActualsGrid`・`WbsTemplateTreeGrid` は `normal` 固定 | `src/features/projects/components/ProjectTreeGrid.tsx` ほか |
| local モードの保存 | 全業務データを localStorage の単一キー `resource-manager-data` に JSON で保存し、保存のたびに全体を Zod で検証して書き直す | `src/infrastructure/storage/json-storage.ts` |
| スナップショット | 別キー `resource-manager-snapshots` に最大20件。容量超過（QuotaExceeded）を扱う | `src/infrastructure/storage/snapshot-storage.ts` |

### 記録されている実測値（再現手段は未確認）

以下は既存の文書とコードコメントにある値で、**計測に使ったスクリプトはリポジトリに見当たらない**。
負荷テストの基準値として使う前に測り直すこと。

| 内容 | 記録場所 |
| --- | --- |
| local モードの実用限界は概ね20〜30案件（3,000〜5,000タスク）。ブラウザの localStorage 上限（一般に5MB 前後）による | [データ永続化と規模の制約](../reference/project/persistence.md) |
| 50案件×200タスクの projects 一覧が圧縮で 6.28MB→0.32MB | `server/src/app.ts` のコメント、同上の文書 |
| 遅延ロード導入で初回の読み込みが単一チャンク 2.9MB→約700KB | [アーキテクチャ](../architecture.md) |

## テストシナリオ

**負荷テストのシナリオ・スクリプトは未整備。** 以下は実装の構造から導いた、用意すべきシナリオの枠
（負荷量・継続時間は未定義）。

| シナリオ | ねらい | 負荷量 | 状態 |
| --- | --- | --- | --- |
| 基準 | 通常利用時の応答時間の基準線を取る | 未定義 | 未整備 |
| ピーク（月次締め前後など） | 更新が集中したときの応答とエラー率 | 未定義 | 未整備 |
| 耐久 | 長時間稼働でのメモリ・接続プール・内蔵スケジューラ（日次ダイジェスト・作業記録の反映）の安定性 | 未定義 | 未整備 |
| スパイク | 始業時などの同時ログインと全件一覧取得の集中 | 未定義 | 未整備 |
| データ規模 | 案件・タスク・アサインを段階的に増やし、一覧 API の応答サイズ・時間とグリッド描画の変化を見る | 未定義 | 未整備 |
| local モードの容量 | データを増やして localStorage の上限へ近づけ、保存失敗時の挙動を見る | 未定義 | 未整備 |

シナリオに含める操作の候補（全件返却の一覧と、計算量の多い画面）: ログイン→ダッシュボード、
案件ツリー（`/projects`）、WBS（`/wbs`）、アサイン（`/assignment`）、ガント（`/schedule`）、
月次実績の CSV 取込、`/api/database/export`、公開 API v1 の集計。

## テスト環境

| 環境 | 構成 | 用途 | 状態 |
| --- | --- | --- | --- |
| 開発 | `npm run dev:postgres`（DB は `docker-compose.yml`、API とクライアントはホストで起動） | 機能確認 | 実在 |
| E2E | `docker-compose.e2e.yml`（tmpfs の使い捨て DB、ポート 55432）＋ `playwright.postgres.config.ts` | 機能 E2E | 実在 |
| 本番相当 | `docker-compose.prod.yml`（web／server／db の3コンテナ） | セルフホスト | 実在 |
| 負荷テスト専用環境 | — | 負荷テスト | **未整備**（サーバーの CPU・メモリ・DB の設定値を含め未定義） |

## テストツール

| 用途 | ツール | 状態 |
| --- | --- | --- |
| API の負荷生成 | — | **未整備**（`package.json`・`server/package.json`・`.github/`・`scripts/` に負荷テストツールの記述なし） |
| ブラウザ性能の計測（Lighthouse 等） | — | **未整備** |
| ベンチマーク（`*.bench.*`） | — | **未整備**（該当ファイルなし） |
| バンドルサイズ | `npm run build` の出力と 1000KB 警告 | 実在（数値をしきい値で落とす仕組みは無い） |
| 圧縮が効くことの確認 | `full-stack.integration.test.ts`「レスポンス圧縮: 大きなJSONがgzipで返る」 | 実在（機能の確認。速度は測っていない） |
| 機能 E2E | Playwright（local は `workers` を CI で1、postgres は常に1） | 実在（性能計測の用途ではない） |

## データ収集指標

実施時に測る項目の枠。値と取得方法は未定義。

| 区分 | 指標 | 取得方法 |
| --- | --- | --- |
| クライアント | 初回表示までの時間、遅延ロードされるチャンクの取得時間、チャンクごとのサイズ | 未定義 |
| クライアント | グリッドの描画時間・スクロール時の応答（行数・列数別） | 未定義 |
| クライアント | local モードの保存1回あたりの時間と `resource-manager-data` の JSON サイズ | 未定義 |
| API | エンドポイント別の応答時間（p50／p95／p99）、スループット、エラー率 | 未定義（Fastify の既定ログに応答時間が出るが、集計の仕組みは無い） |
| API | 一覧 API の圧縮前後の応答サイズ | 未定義 |
| サーバー | CPU・メモリ・イベントループ遅延 | 未定義（メトリクスのエンドポイントは実装に無い） |
| DB | 接続数、遅いクエリ、テーブルサイズ（監査ログは単調増加） | 未定義 |
| ネットワーク | nginx での中継時間、60秒のタイムアウトに達した件数 | 未定義 |

## 合格基準

**未定義。** 性能目標値が決まっていないため合否の基準を置けない。現時点で機械的に確かめられるのは次の2点のみ。

| 確認 | 手段 |
| --- | --- |
| 1000KB を超えるチャンクが出ていない | `npm run build` の警告の有無を目視 |
| 大きな JSON 応答が圧縮される | `npm --prefix server run test:run` |

## 未確定事項

- 性能目標値（応答時間・同時利用者数・データ規模・エラー率）の全項目。
- 負荷テストのツール選定、シナリオの負荷量と継続時間、実施環境の構成、実施時期と担当。
- 一覧 API の全件返却がどの規模まで許容できるか。圧縮で転送量は減るが、サーバー側の取得・直列化とクライアント側の保持は件数に比例する。
- DB 接続プールの上限と、同時利用者数に対する妥当性。
- `server/src/db/schema.ts` の索引定義が想定データ量に対して足りているか（実行計画での確認は行っていない）。
- 「記録されている実測値」の再計測。計測手順が残っていないため、条件を揃えて測り直す必要がある。
- AG Grid の行・列仮想化が各画面で実際にどこまで効いているか。本書は設定値（`rowBuffer`・`domLayout`）の確認に留まり、描画行数の実測はしていない。
