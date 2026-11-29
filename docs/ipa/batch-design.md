---
type: document
title: "バッチ設計書"
description: "triplan に実在する定期実行・非同期処理・運用スクリプト（サーバー内蔵のタイマー2本、通知、Webhook 受信、監査証跡のパージ、CLI、GitHub Actions の定期ジョブ）を一覧にし、起動方法・入出力・冪等性・失敗時の扱いを実装から読み取ってまとめた文書。"
tags: [ipa, 基本設計, バッチ設計, operations]
status: draft
sources:
  - resource: "リポジトリ実装（ブランチ docs/ipa-techdocs-okf・コミット 557e48d 時点）"
  - resource: "server/src/index.ts"
    title: "サーバー内蔵スケジューラの起動箇所"
  - resource: "server/package.json"
    title: "運用スクリプト（db:* ほか）の定義"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱の IPA 準拠ドキュメントテンプレート「バッチ設計書」（章立ての雛形）"
  - resource: "IPA 機能要件の合意形成ガイド"
    title: "バッチ編"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:07:51Z }
---

## この文書の位置づけ

稼働中の実装からリバースエンジニアリングで起こしたバッチ設計書である。
章立てはアプリ自身が持つ IPA 準拠テンプレート（`src/shared/data/document-template-master.ts` の「バッチ設計書」）に従う。

### 前提: 常駐のバッチ基盤は無い

- ジョブスケジューラ（cron・ジョブ管理製品）、ジョブキュー、ワーカープロセスは実装に含まれない。`docker-compose.prod.yml` のサービスは `web`・`server`・`db` の3つだけである。
- 定期実行は、API サーバーのプロセス内で動く `setInterval` のタイマー2本だけ（BAT-01・BAT-02）。
- それ以外は、リクエストを契機にした非同期処理、管理者が画面や CLI から手で起動する処理、GitHub Actions のジョブである。
- **local モードにバッチは無い**。以下はすべて postgres モード（`server/`）か、開発・CI の道具である。
- バッチ ID（`BAT-*`）はこの文書で振った番号で、実装には存在しない。

## バッチ処理一覧

### サーバー内の定期実行

| バッチID | 名称 | 起動 | 周期 | 実装 |
| --- | --- | --- | --- | --- |
| BAT-01 | 作業記録の日付の変わり目の反映 | サーバー起動時に自動で開始 | 60秒ごとに業務日付を確かめる | `server/src/daily-records/scheduler.ts` |
| BAT-02 | 日次ダイジェストの送信 | サーバー起動時に自動で開始（`NOTIFY_DIGEST_TIME` を設定したときだけ） | 30秒ごとに時刻を確かめ、設定時刻の分に1日1回 | `server/src/index.ts`・`notifications/digest.ts` |

### リクエストを契機にした非同期処理

| バッチID | 名称 | 契機 | 実装 |
| --- | --- | --- | --- |
| BAT-03 | 即時イベント通知 | 月次締め／解除の登録、変更要求の承認／却下 | `server/src/notifications/events.ts`・`dispatch.ts`・`sender.ts` |
| BAT-04 | 外部ツールからの完了同期（Webhook 受信） | 外部ツールからの `POST /api/webhooks/tasks/:source` | `server/src/routes/webhooks.ts` |

### 管理者が手で起動する処理（API）

| バッチID | 名称 | 起動 | 権限 | 実装 |
| --- | --- | --- | --- | --- |
| BAT-05 | 監査証跡のパージ | `DELETE /api/auditLogs?days=`（監査証跡の画面から） | `users:manage` | `server/src/routes/audit-logs.ts` |
| BAT-06 | 日次ダイジェストの手動送信 | `POST /api/notifications/digest/send`（通知設定の画面から） | `users:manage` | `server/src/routes/notifications.ts` |
| BAT-07 | 全データの丸ごと入出力 | `GET /api/database/export`・`POST /api/database/import` | admin | `server/src/routes/database.ts`・`db/export-database.ts`・`db/import-database.ts` |

### 運用スクリプト（CLI）

| バッチID | 名称 | コマンド | 実装 |
| --- | --- | --- | --- |
| BAT-08 | DB マイグレーションの適用 | `npm --prefix server run db:migrate` | `server/src/db/migrate.ts` |
| BAT-09 | 管理者ユーザーの作成 | `npm --prefix server run db:seed-admin -- --email=... --name=... --password=...` | `server/src/scripts/create-admin.ts` |
| BAT-10 | localStorage から PostgreSQL への移行 | `npm --prefix server run db:migrate-from-json -- --file=...` | `server/src/scripts/migrate-to-postgres.ts` |
| BAT-11 | 外部ツール接続の実アカウント検証 | `npm --prefix server run verify:external-tool` | `server/src/scripts/verify-external-tool.ts` |
| BAT-12 | postgres モードの開発環境の一括起動 | `npm run dev:postgres` | `scripts/dev-postgres.sh` |
| BAT-13 | ドキュメント用スクリーンショットの撮影 | `node scripts/capture-doc-screenshots.mjs` | `scripts/capture-doc-screenshots.mjs` |

`server/package.json` には他に `db:generate`（マイグレーションファイルの生成）と `db:studio`（Drizzle Studio）がある。どちらも開発時に手で使う道具である。

### GitHub Actions のジョブ

| バッチID | ワークフロー | 起動 | 内容 |
| --- | --- | --- | --- |
| BAT-14 | `codeql.yml` | 定期（cron `0 0 * * 2`）＋ main への push・main 向けの pull request・手動 | CodeQL の解析 |
| BAT-15 | `security-audit.yml` | 定期（cron `0 0 * * 1`）＋ main への push・pull request・手動 | クライアントとサーバーそれぞれで `npm audit --audit-level=high` |
| BAT-16 | `dependabot.yml` | 週次（npm のルート・npm の `/server`・github-actions の3系統。npm の2系統は月曜 09:00） | 依存更新の pull request を作る |
| — | `ci.yml`・`e2e.yml` | push・pull request・手動 | 検査とテスト（定期実行ではない） |
| — | `release-please.yml` | `main` への push | リリース用 pull request の管理（定期実行ではない） |
| — | `docker-publish.yml` | GitHub Release の公開・手動 | コンテナイメージの公開（[システム方式設計書](system-architecture.md)） |

GitHub Actions の cron は UTC で評価される。

## バッチジョブフロー図

### サーバーの起動から定期実行まで

```mermaid
flowchart TB
  Start["コンテナ起動<br/>npm run db:migrate && npm run start"]
  Mig["BAT-08 マイグレーション適用"]
  Listen["Fastify が待ち受け開始"]
  Rec["BAT-01 作業記録の反映<br/>起動直後に1回 → 60秒ごと"]
  Dig{"NOTIFY_DIGEST_TIME<br/>が設定されているか"}
  DigOn["BAT-02 ダイジェスト<br/>30秒ごとに時刻を確認"]
  DigOff["スケジューラを始めない"]
  Start --> Mig --> Listen
  Listen --> Rec
  Listen --> Dig
  Dig -- "はい" --> DigOn
  Dig -- "いいえ" --> DigOff
```

マイグレーションが失敗すると `&&` により `npm run start` は実行されず、サーバーは起動しない。

### 作業記録の反映（BAT-01）

```mermaid
flowchart TB
  Tick["60秒ごとの tick<br/>または一覧・公開 API・ダイジェスト・エクスポートの読込前"]
  Cache{"このプロセスで<br/>今日の分を確認済みか"}
  Lock["トランザクション開始<br/>advisory lock を取得"]
  State{"reconciled_as_of が<br/>今日以降か"}
  Pairs["対象の担当者×月を列挙<br/>新しく実績になった枠 + 日次が所有する月すべて"]
  Each["担当者×月ごとに別トランザクションで再集計"]
  Ok{"全件成功か"}
  Adv["reconciled_as_of を今日へ進める"]
  Fail["例外。日付は進めない<br/>次の tick でやり直す"]
  End["何もしない"]
  Tick --> Cache
  Cache -- "はい" --> End
  Cache -- "いいえ" --> Lock --> State
  State -- "はい" --> End
  State -- "いいえ" --> Pairs --> Each --> Ok
  Ok -- "はい" --> Adv
  Ok -- "いいえ" --> Fail
```

## 個別バッチ設計

### バッチID: BAT-01 作業記録の日付の変わり目の反映

| 項目 | 内容 |
| --- | --- |
| 処理概要・目的 | 作業記録の枠は、計上日の翌日0時に予定から実績へ変わる。書き込みが無くても日付が進むだけで月次実績が変わるので、「どの日付まで反映したか」を DB に持ち、今日まで追いつかせる |
| 起動 | `startDailyRecordScheduler`。`index.ts` の `listen()` 成功後に呼ばれる。起動直後に1回、以後60秒ごと。同じ関数を、一覧などの読込の前にも呼ぶ |
| 日付の基準 | 業務タイムゾーン `APP_TIME_ZONE`（既定 `Asia/Tokyo`）の「今日」 |
| 入力 | `daily_record_reconcile_state.reconciled_as_of`、作業記録の枠、日次が所有する担当者×月、全社設定の人月換算値（未設定なら8時間・20日）、締め済み月 |
| 出力 | `assignments.actualMonthlyValues` の更新、計画外作業のタスク・アサイン行の作成、所有の記録（`daily_record_managed_months`）、監査証跡、`reconciled_as_of` の更新 |
| 処理の要点 | 新しく実績になった枠の担当者×月に加え、日次が所有する担当者×月をすべて再集計する。締め済み月には何もしない |
| 冪等性 | あり。担当者×月の再集計は何度呼んでも同じ結果になる |
| 多重起動 | プロセス内は進行中の処理を1つにまとめる。複数プロセスは `pg_advisory_xact_lock` で直列になり、後から来た方は反映済みの日付を見て何もしない |
| エラーハンドリング | 担当者×月は1件ずつ別トランザクション。1件が失敗しても残りを続け、最後に `ReconcileIncompleteError` を投げる。このとき `reconciled_as_of` は進めず、次の tick でやり直す。ログにはエラーの種類だけを残す（SQL の引数を出さないため） |
| 読込時の失敗 | 読込は止めず、前回までに反映済みの値を返す。失敗後60秒は再試行しない |

### バッチID: BAT-02 日次ダイジェストの送信

| 項目 | 内容 |
| --- | --- |
| 処理概要・目的 | アラートセンターと同じ判定（`shared/utils/alert-utils.ts` の純関数）をサーバーで実行し、当日のアラートを重大度順に1通にまとめて各通知チャンネルへ送る |
| 起動 | `startDigestScheduler`（`index.ts`）。`NOTIFY_DIGEST_TIME`（`HH:MM`）が未設定ならスケジューラ自体を始めない |
| 時刻の基準 | サーバープロセスのローカル時刻（`Date#getHours`・`getMinutes`）。`APP_TIME_ZONE` は参照しない |
| 発火の条件 | 30秒ごとに現在の `HH:MM` を見て、設定時刻と一致し、かつその日まだ発火していないとき。設定時刻の分にプロセスが動いていなければ、その日は送らない（後から追いつく処理は無い） |
| 入力 | 業務データ一式（案件・WBS・アサイン・予算・ベースライン・請求マイルストン・リスクなど）、通知チャンネルの設定、`notificationLogs` |
| 出力 | 各チャンネルへのメッセージ送信、`notificationLogs` への追記、サーバーログ（`sent`・`skipped`・`alerts` の件数） |
| 処理の要点 | 判定の前に BAT-01 の追いつきを行う。チャンネルごとに `minSeverity` で絞り、対象が0件のチャンネルには送らない。文面に具体的な金額は含めない |
| 冪等性 | 同じ日に成功したダイジェストのログがあるチャンネルはスキップする。プロセス内の日付ガードと合わせて、再起動後の二重送信も防ぐ |
| エラーハンドリング | 例外を外へ投げない。送信の失敗はログに残るだけで、再実行は BAT-06（手動送信）で行う |

### バッチID: BAT-03 即時イベント通知

| 項目 | 内容 |
| --- | --- |
| 処理概要・目的 | サーバーが確実に捕まえられる状態変化を、通知チャンネルへすぐに知らせる |
| 起動 | 月次締めイベントの作成後、変更要求が `pending` から `approved`／`rejected` へ変わった更新後。呼び出し元は完了を待たない（fire-and-forget） |
| 入力 | イベントの内容、案件名、通知チャンネルの設定 |
| 出力 | 各チャンネルへのメッセージ送信、`notificationLogs` への追記 |
| 宛先 | Slack・Teams・Google Chat・Discord・Chatwork・汎用 Webhook（`generic`）の6種（`notifications/message.ts`） |
| 送信の制御 | タイムアウト10秒。429 と 5xx のときだけ1回再送する（429 は `Retry-After` を尊重し上限60秒、5xx は1秒待つ）。4xx は再送しない |
| 冪等性 | 同じ状態への再更新や他の項目の編集では再通知しない。送信そのものの重複排除は無い |
| エラーハンドリング | チャンネルごとに独立して送り、1つの失敗が他を止めない。例外は握りつぶし、業務処理の応答を失敗させない。結果は `notificationLogs` に残る |

### バッチID: BAT-04 外部ツールからの完了同期（Webhook 受信）

| 項目 | 内容 |
| --- | --- |
| 処理概要・目的 | 外部実行管理ツールでタスクが完了したことを受け取り、WBS の完了状態へ反映する |
| 起動 | 外部ツールからの `POST /api/webhooks/tasks/:source`。`source` は generic・backlog・jira・github・asana |
| 認証 | URL のクエリ `secret` と `TASK_WEBHOOK_SECRET` の一致。未設定のときは全て 401。Asana は `ASANA_ACCESS_TOKEN` が無いと無効 |
| 入力 | 各ツールの Webhook ペイロード。Asana はイベントにタスクの詳細が載らないので、受信後に Asana API へ取りに行く |
| 出力 | タスクの完了状態の更新、外部 ID の学習、同期ログ（`TaskSyncLog`） |
| 突合の順 | ①学習済みの外部 ID → ②件名の `[コード]` またはコードそのもの → ③タスク名の完全一致（リーフだけ）。複数一致・リーフでないものはスキップ |
| 冪等性 | あり。同じイベントの再送は「変化なし」に収束し、ログも増えない |
| エラーハンドリング | 突合できない・解釈できないイベントは 202 で受理し、スキップとして記録する（4xx を返すと外部ツールの再送や Webhook の自動無効化を招くため）。未知の `source` は 404 |

詳細は [外部連携](../reference/project/features-integration.md) を参照。

### バッチID: BAT-05 監査証跡のパージ

| 項目 | 内容 |
| --- | --- |
| 処理概要・目的 | 保持期間を過ぎた監査ログをまとめて削除する |
| 起動 | 管理者の手動操作（`DELETE /api/auditLogs?days=`）。**自動では実行されない**（定期的に消すタイマーやジョブは無い） |
| 入力 | 保持日数 `days`。受け付ける値は 365・180・90 だけ |
| 出力 | 基準日時より古い `auditLogs` の削除と、削除したこと自体の監査記録（保持日数を含む） |
| 基準日時 | サーバーの時計で「現在 − days 日」を算出する。クライアントが送った日時は使わない |
| 冪等性 | 同じ日数で再実行しても、対象が残っていなければ追加の削除は起きない |
| エラーハンドリング | 削除と監査記録は同一トランザクション。許可されていない `days` は拒否する。id を指定した個別削除の経路は無い |

### バッチID: BAT-06 日次ダイジェストの手動送信

BAT-02 と同じ `sendDailyDigest` を `force: true` で呼ぶ。同日の再送防止を無効にするので、押すたびに送られる。
スケジューラ（`NOTIFY_DIGEST_TIME`）の設定とは独立に、いつでも実行できる。応答として送信数・スキップ数・アラート数を返す。

### バッチID: BAT-07 全データの丸ごと入出力

| 項目 | 内容 |
| --- | --- |
| 処理概要・目的 | 業務データ全体を JSON で取り出す／置き換える。移行とバックアップからの復元が用途 |
| 起動 | 管理者の手動操作（データ管理の画面、または BAT-10） |
| 入力（import） | `Database` 型の JSON。`DatabaseSchema` で検証し、不正なら 400 |
| 出力（import） | 業務テーブル41個（`app_settings` と日次の作業記録の3テーブルを含む。`server/src/db/import-database.ts` の `BUSINESS_TABLE_NAMES`）を、トランザクション内で TRUNCATE してから入れ直す |
| 冪等性 | import は全置換なので、同じ入力なら同じ状態になる。ただし**既存の業務データをすべて消す破壊的な操作**である |
| エラーハンドリング | 1つのトランザクションで実行する。`projects` は自己参照があるため、親を空で入れてから更新する2段階で投入する |

### バッチID: BAT-08 DB マイグレーションの適用

| 項目 | 内容 |
| --- | --- |
| 起動 | CLI。本番のコンテナでは起動のたびに自動で実行される（`docker/server.Dockerfile` の `CMD`） |
| 入力 | `server/drizzle/migrations` のマイグレーションファイル、`DATABASE_URL` |
| 出力 | スキーマの変更 |
| 冪等性 | あり。適用済みのものはスキップされる（drizzle-orm の migrator） |
| エラーハンドリング | 失敗するとメッセージを出して終了コード1で終わる |

### バッチID: BAT-09 管理者ユーザーの作成

| 項目 | 内容 |
| --- | --- |
| 処理概要・目的 | 自己登録のエンドポイントが無いので、最初の管理者をこの CLI で作る |
| 入力 | `--email`・`--name`・`--password`（8文字以上）。任意で `--role`（既定 admin）、`--reset-password` |
| 出力 | `users` への1行の追加、または既存ユーザーのパスワードの再設定 |
| 冪等性 | 同じメールのユーザーが既にいれば何も変えない。`--reset-password` を付けたときだけパスワードを再設定する |
| エラーハンドリング | 引数の不足・短いパスワード・不正なロールは、メッセージを出して終了コード1で終わる |

### バッチID: BAT-10 localStorage から PostgreSQL への移行

| 項目 | 内容 |
| --- | --- |
| 処理概要・目的 | local モードのデータを postgres モードへ一度だけ移す |
| 入力 | 画面の「JSON エクスポート」で落としたファイル（`--file=`） |
| 出力 | BAT-07 の import と同じ実装（`importDatabaseData`）で全置換 |
| 事前確認 | `--dry-run` を付けると、Zod での検証と件数の表示だけを行い、DB へは書かない |
| 冪等性 | 全置換なので、同じファイルなら同じ状態になる。投入先の既存データは消える |
| エラーハンドリング | 検証に失敗すると問題点を出力して終了コード1で終わる。投入の失敗も終了コード1 |

### バッチID: BAT-11 外部ツール接続の実アカウント検証

| 項目 | 内容 |
| --- | --- |
| 処理概要・目的 | 統合テストは外部 API を差し替えているので、実際の API との相性をこの CLI で確かめる |
| 入力 | 環境変数 `EXT_TOOL`（backlog・asana・jira・github）、`EXT_TOKEN`、`EXT_BASE_URL`、`EXT_EMAIL`、`EXT_TARGET`、`EXT_CREATE` |
| 出力 | 標準出力の検証結果（トークンは伏せ字）。`EXT_CREATE=1` のときだけ、外部ツールに実際に1件起票する |
| DB・サーバー | どちらも不要 |
| 冪等性 | 接続テストは読み取りだけ。`EXT_CREATE=1` は実行のたびに1件増える |
| エラーハンドリング | 失敗するとメッセージを出して終了コード1で終わる |

### バッチID: BAT-12 postgres モードの開発環境の一括起動

`scripts/dev-postgres.sh`。Docker の起動 → 環境変数ファイルの用意 → 依存のインストール → BAT-08 → BAT-09 → API サーバーとクライアントの起動、を順に行う。
各ステップは冪等で、済んでいるものは飛ばす。`--reset-admin` で管理者のパスワードを再設定し、`--reset-db` で DB を作り直す（`docker compose down -v`）。
`Ctrl+C` でサーバーとクライアントを止める。DB のコンテナは止めない。開発専用である。

### バッチID: BAT-13 ドキュメント用スクリーンショットの撮影

`scripts/capture-doc-screenshots.mjs`。Vite の開発サーバーをポート5273（`DOC_SHOT_PORT` で変更可）で起動し、空の localStorage からウィザードでデモデータを入れて各画面を撮る。
出力先は `docs/guide/images/*.png`。E2E テストとは独立している。

### バッチID: BAT-14〜16 GitHub Actions の定期ジョブ

| バッチID | 入力 | 出力 | 失敗時 |
| --- | --- | --- | --- |
| BAT-14 CodeQL | リポジトリのコード | 解析結果 | ワークフローが失敗として表示される |
| BAT-15 security-audit | 両 `package-lock.json` | `npm audit` の結果 | high 以上の脆弱性があるとジョブが失敗する |
| BAT-16 Dependabot | 両 `package.json`・ワークフロー定義 | 依存更新の pull request | — |

どれもリポジトリに対する検査で、稼働中のシステムやそのデータには触れない。

### 性能目標・処理件数見積もり

どのバッチにも、性能目標・処理件数の見積もりは実装に定義されていない（「未確定事項」参照）。
実装から分かるのは次の点だけである。

- BAT-01 は、追いつくたびに日次が所有する担当者×月をすべて再集計する。件数に比例して時間がかかる作りである。
- BAT-02 は、判定のために業務データ一式を読み込む。本文に載せるアラートには上限があり、超えた分は「ほかN件」にまとめる。
- BAT-03 の送信は1チャンネルあたりタイムアウト10秒・再送1回まで。

## 未確定事項

- 各バッチの性能目標と処理件数の見積もり、実測値。
- BAT-01・BAT-02 が失敗し続けたときに気づく手段（ログに出るだけで、通知や監視の仕組みは実装に無い）。
- BAT-02 の時刻の基準（サーバーのローカル時刻で判定する。コンテナのタイムゾーン設定は compose ファイルに無く、`APP_TIME_ZONE` とそろえる運用かどうかは読み取れない）。
- BAT-02 で設定時刻にサーバーが止まっていた日の扱い（実装は送らないまま翌日になる。手動送信で補う運用かどうか）。
- 監査証跡の保持期間の方針（365・180・90日のどれを使うか、誰がどの頻度でパージするか）。自動パージの要否。
- データベースの定期バックアップ（取得の仕組みは実装に無い。BAT-07 のエクスポートを使うのか、DB 側で取るのか）。
- `refreshTokens`・`notificationLogs`・同期ログなど、増え続けるテーブルの整理（削除する処理はこの調査の範囲では見つけていない。網羅的には確かめていない）。
- API サーバーを複数プロセスで動かす場合の BAT-02 の扱い（プロセスごとにタイマーが動く。同日の再送防止はログで判定するが、同時刻に並行して走った場合の動きは確かめていない）。
- GitHub Actions の定期ジョブ（BAT-14〜16）が失敗・検出したときの対応手順と担当。
- バッチ ID の正式な採番規則（この文書の `BAT-*` は仮の番号）。
