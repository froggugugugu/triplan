---
type: document
title: "システムテスト計画書"
description: "PlaywrightによるブラウザE2E（localモード・postgresモード）とアクセシビリティ検査の対象範囲・環境・実行コマンド・観点・合格基準をまとめる。"
tags: [ipa, システムテスト, e2e, アクセシビリティ]
status: draft
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
    title: "playwright.config.ts / playwright.postgres.config.ts / docker-compose.e2e.yml / e2e/ / e2e-postgres/ / .github/workflows/e2e.yml / project-config.md §7・§8"
  - resource: "ローカル実行結果（2026-11-29、npx playwright test --list・npx playwright test -c playwright.postgres.config.ts --list）"
    title: "テストファイル数・テストケース数（一覧表示による件数。テストの実行はしていない）"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱のIPA準拠テンプレート「システムテスト計画書」（章立ての雛形）"
  - resource: "IPA 共通フレーム2013（SLCP-JCF2013） システム適格性確認テストプロセス"
    title: "共通フレーム2013 システム適格性確認テストプロセス"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:10:00Z }
---

## テスト目的・スコープ

共通の方針は [テスト実施方針書](test-policy.md) を参照。本書はシステムテスト（実ブラウザでの通し検証）だけを扱う。

| 項目 | 内容 |
| ---- | ---- |
| 目的 | 実ブラウザで画面を操作し、業務の流れ・永続化・権限・アクセシビリティが仕様どおりであることを確かめる |
| 手段 | Playwright 1.65.1（Chromium）、`@axe-core/playwright` 4.14.0 |
| 対象モード | localモード（`e2e/`。サーバー不要）と postgresモード（`e2e-postgres/`。APIサーバーとDBを起動） |
| 位置づけ | 単体・結合で検出できない、実ストレージ・実ブラウザ・実DBで初めて出る不具合を検出する |

要件定義書に対する要件単位の対応表（トレーサビリティ）は、リポジトリには無い。E2Eは画面・機能単位で構成されている。

## テスト対象範囲

| 区分 | 自動テスト | 内容 |
| ---- | ---------- | ---- |
| 機能要件テスト | あり | 各画面のCRUD・表示・CSV出力・設定の引き継ぎなど（`e2e/` の各 spec） |
| 業務シナリオテスト | あり | 予算計画のシナリオ（`e2e/budget-planning-scenario.spec.ts`）、5ロールのペルソナ別ジャーニー（`e2e-postgres/persona-journeys.spec.ts`） |
| 永続化 | あり | local: 実 `localStorage` へ保存されリロード後も残ること。postgres: 実DBへ保存されリロード後も残ること |
| 権限 | あり | postgresモードで、ロールごとに実際に画面を開いて確かめる（`e2e-postgres/`） |
| アクセシビリティ | あり | WCAG 2.1 A/AA の自動検査（下記） |
| 性能テスト | **なし** | 負荷シナリオ・応答時間の検証は無い |
| 可用性テスト | **なし** | 障害注入・フェイルオーバーの検証は無い |
| セキュリティ | 一部 | 権限境界はE2Eと統合テストで検証。脆弱性は `npm audit` と CodeQL（[開発方針書](development-policy.md)）。侵入テストは無い |
| ブラウザ互換 | **なし** | Chromium のみ（`projects` に `chromium` だけを定義） |

画面の一覧は [ルーティング](../reference/project/routing.md) を参照。

## テスト環境

### 環境構成

| 項目 | localモード | postgresモード |
| ---- | ----------- | -------------- |
| 設定ファイル | `playwright.config.ts` | `playwright.postgres.config.ts` |
| テストの置き場所 | `e2e/` | `e2e-postgres/`（`**/*.spec.ts`） |
| ブラウザ | Chromium（`Desktop Chrome`） | Chromium（`Desktop Chrome`） |
| クライアント | `npm run dev -- --port <port> --strictPort`（既定5173。`E2E_PORT` で変更可） | `npx vite --port 5373 --strictPort`（`VITE_STORAGE_MODE=postgres`） |
| APIサーバー | なし | `server/` で `npx tsx src/index.ts`（ポート3101、`/api/health` で起動確認） |
| DB | なし（`localStorage`） | `docker-compose.e2e.yml` の `postgres:16-alpine`（ポート55432、データは tmpfs で使い捨て） |
| Docker | 不要 | **必要** |
| 並列実行 | `fullyParallel: true`（CIではワーカー1） | ワーカー1（単一DBを共有するため） |
| 再試行 | CIでは2回、ローカルでは0回 | 設定なし（既定値） |
| タイムアウト | 設定なし（既定値） | 1テスト60秒 |
| 既存サーバーの再利用 | ローカルでは再利用、CIでは再利用しない | 再利用しない |
| 記録 | 初回の再試行でトレース、失敗時にスクリーンショット | 初回の再試行でトレース |
| レポート | HTML（`playwright-report/`） | list と HTML（`testreport/e2e-postgres/`） |
| `test.only` の混入 | CIでは失敗にする（`forbidOnly`） | 設定なし |

本番相当の環境（本番用の Docker イメージや nginx 構成）に対するE2Eは無い。どちらのモードも Vite の開発サーバーを相手にする。

postgresモードの前準備と後始末（`e2e-postgres/global-setup.ts`・`global-teardown.ts`）:

```mermaid
flowchart TD
    A[docker compose -f docker-compose.e2e.yml up -d --wait] --> B[npm --prefix server run db:migrate]
    B --> C[db:seed-admin で admin を作成]
    C --> D[manager・editor・viewer・partner を作成]
    D --> E[APIサーバーと Vite を起動]
    E --> F[テスト実行]
    F --> G[docker compose -f docker-compose.e2e.yml down -v]
```

### テストデータ方針

| モード | 方針 | 出どころ |
| ------ | ---- | -------- |
| local | `localStorage` の単一キー `resource-manager-data` へ `page.evaluate()` でシードを書き込んでから画面を開く | `project-config.md` §8、[開発パターン集](../development-patterns.md) §8 |
| local | シードのidは `0-9a-f` だけの完全なUUID形式にする（不正だと静かに空データへフォールバックする） | [開発パターン集](../development-patterns.md) §10 |
| local | 表示年度が現在日時で決まる画面は、`page.clock.setFixedTime()` で時刻を固定する | `e2e/a11y.spec.ts` |
| postgres | 利用者は前準備でCLIから5ロール分を作る。業務データはテストの中で画面から作る | `e2e-postgres/global-setup.ts` |
| postgres | DBは実行ごとに作り直す（tmpfs・`down -v`） | `docker-compose.e2e.yml` |
| 共通 | 資格情報・鍵はテスト専用の固定値。本番データは使わない | `e2e-postgres/global-setup.ts` |

E2Eを書くときのセレクタ指定（AG Grid は行IDと列ID）やナビゲーションの回避策は
[開発パターン集](../development-patterns.md) §8 と [テスト・E2Eの問題事例](../reference/patterns/pitfalls-testing.md) を参照。

## テスト種別

| テスト種別 | 目的 | 主なテスト内容 | 現状 |
| ---------- | ---- | -------------- | ---- |
| 機能テスト | 機能要件を満たすか | 各画面の操作・表示・CSV出力・永続化 | `e2e/`（localモード） |
| 業務シナリオテスト | 実業務フローの通し確認 | 予算計画のシナリオ、ロール別のジャーニー、ログイン〜CRUD〜リロード | `e2e/`・`e2e-postgres/` |
| 権限テスト | ロールごとに見える・できることが正しいか | admin・manager・editor・viewer・partner で画面を開く | `e2e-postgres/` |
| アクセシビリティテスト | WCAG 2.1 A/AA の自動検査で違反が無いか | 画面・ダークモード・ダイアログを axe で検査 | `e2e/a11y.spec.ts` ほか |
| 性能テスト | 応答時間・スループット | 負荷シナリオ | **未実施（自動テストなし）** |
| 可用性テスト | 障害時の振る舞い | 障害注入・フェイルオーバー | **未実施（自動テストなし）** |

### アクセシビリティ検査の内訳

`e2e/a11y.spec.ts` は、axe のタグ `wcag2a`・`wcag2aa`・`wcag21a`・`wcag21aa` で検査し、**違反0件**を期待値にしている。

| 対象 | 件数 | 内容 |
| ---- | ---: | ---- |
| 画面（ライト） | 18 | ダッシュボード・チーム・プロジェクト・WBS・スケジュール・アサイン・予算管理・月次実績・月次明細・レポート・プロジェクトサマリー・ポートフォリオ・見積・技術タグ・所属会社・全社設定・データ管理 ほか |
| 画面（ダークモード） | 4 | ライトとダークで配色トークンが別系統のため、両方を検査する |
| ダイアログ | 6 | プロジェクト追加・リスク登録簿・見積を記録・担当者追加・所属会社追加・技術タグ追加 |
| **計** | **28** | — |

- postgresモード専用の作業記録画面は、`e2e-postgres/daily-records.spec.ts` の中で同じタグを使って検査する
- 新しい画面・ダイアログを追加したら `e2e/a11y.spec.ts` の対象リストへ足す（[開発パターン集](../development-patterns.md) §9）
- 自動検査で検出できる範囲に限る。スクリーンリーダーでの手動確認の記録は無い

## テストケース一覧

テストケースは [テスト一覧: E2E](../reference/architecture/tests-e2e.md) に記録している。本書には書き写さない。

### 現時点のテストファイル数

2026-11-29 に数えた値。ファイル数の数え方は `find e2e -type f -name '*.spec.ts'` と
`find e2e-postgres -type f -name '*.spec.ts'`。テストケース数は Playwright の一覧表示（`--list`）の件数で、
**このときテストの実行はしていない**（合否は確認していない）。

| 区分 | 場所 | spec ファイル数 | テストケース数 | 補助ファイル |
| ---- | ---- | --------------: | -------------: | ------------ |
| localモード | `e2e/` | 44 | 269（うち `a11y.spec.ts` が28） | `e2e/helpers/workspace.ts` |
| postgresモード | `e2e-postgres/` | 4 | 37 | `global-setup.ts`・`global-teardown.ts`・`personas.ts` |

postgresモードの内訳:

| spec | テストケース数 | 内容 |
| ---- | -------------: | ---- |
| `smoke.spec.ts` | 3 | ログイン→作成→リロード後の永続化、連続編集（楽観ロック） |
| `persona-journeys.spec.ts` | 15 | 共通データ準備と、5ロール（admin・manager・editor・viewer・partner）のジャーニー。直列実行 |
| `daily-records.spec.ts` | 18 | 日次の作業記録（アクセシビリティ検査を含む） |
| `logout.spec.ts` | 1 | ログアウト |

### 実行コマンド

| 目的 | コマンド |
| ---- | -------- |
| localモードを実行 | `npm run e2e` |
| localモードをUIモードで実行 | `npm run e2e:ui` |
| ポートを変えて実行 | `E2E_PORT=5273 npx playwright test` |
| 1ファイルだけ実行 | `npx playwright test e2e/a11y.spec.ts` |
| postgresモードを実行（Docker必須） | `npm run e2e:postgres` |
| 件数だけ確認 | `npx playwright test --list` |

## 合格基準

| 基準 | 値 | 出どころ |
| ---- | -- | -------- |
| テスト失敗数 | 0件（全件パス） | `.agents/quality-gates.md` |
| アクセシビリティ | axe の違反0件（WCAG 2.1 A/AA のタグ）。基準は WCAG 2.1 AA（目標） | `e2e/a11y.spec.ts`、`project-config.md` §7 |
| CI | `e2e` ワークフローの `playwright` ジョブが成功（main の必須チェック。localモードのみ） | ブランチ保護、`.github/workflows/e2e.yml` |
| CIでの再試行 | 2回まで再試行して通れば成功として扱われる | `playwright.config.ts` |
| 実装ゲート・検証ゲート | 実アプリでの動作確認（`/verify` またはE2E）を証拠に含める | `.agents/quality-gates.md` |
| 性能・可用性の合格基準 | 未定義 | — |
| 残存バグの許容 | 未定義 | — |

### 開始基準

- 単体テスト・結合テストが通っている（[単体テスト計画書](unit-test-plan.md)・[結合テスト計画書](integration-test-plan.md)）
- `npm ci` が済み、Chromium が入っている（`npx playwright install chromium`。CIでは `--with-deps`）
- localモード: 使うポート（既定5173）が空いている。`--strictPort` のため、使用中だと Vite の起動が失敗する
- postgresモード: Docker が起動しており、ポート55432・3101・5373 が空いている。`server/` でも `npm ci` 済み

### 終了基準

- 上の合格基準を満たす
- 追加・変更したテストを [テスト一覧: E2E](../reference/architecture/tests-e2e.md) へ1行で追記している
- 新しい画面・ダイアログを `e2e/a11y.spec.ts` の対象へ追加している
- 実行コマンドと結果（pass/fail 件数）を報告に添えている（`AGENTS.md`）

## テストスケジュール

工程としての日程は定義されていない。

| 時点 | 実行されるもの | 出どころ |
| ---- | -------------- | -------- |
| PR・main への push・手動 | localモードのE2E（`e2e` ワークフロー。制限時間40分） | `.github/workflows/e2e.yml` |
| 失敗時 | `playwright-report/` と `test-results/` を成果物として7日間保存 | 同上 |
| 手元での実行 | postgresモードのE2E（CIでは実行していない） | `.github/workflows/e2e.yml` のコメント |

push 前のフックではE2Eは走らない（`.husky/pre-push`）。

## テスト体制

担当者の割り当てはリポジトリから読み取れない。仕組みとしての役割分担は [テスト実施方針書](test-policy.md) の「体制・役割」を参照。

| 役割 | 担当 | 責務 |
| ---- | ---- | ---- |
| E2Eの作成・保守 | 未定義（実装した人またはAIエージェントが、`/e2e-testing` スキルを使って行う運用） | テストとテスト一覧の更新 |
| 自動判定 | GitHub Actions（`e2e`） | 失敗時にマージを止める |
| postgresモードE2Eの実行 | 未定義（手元での実行） | — |
| 受け入れの判定 | 未定義 | — |

## 未確定事項

| 項目 | 状況 |
| ---- | ---- |
| 要件とテストケースの対応表（トレーサビリティ） | リポジトリに無い |
| 性能テスト（応答時間・スループット・負荷）の計画と目標値 | 未定義。自動テストなし |
| 可用性テスト（障害注入・フェイルオーバー）の計画 | 未定義。自動テストなし |
| 本番相当環境（本番用イメージ・nginx構成）でのテスト | 未定義。E2Eは Vite の開発サーバーが相手 |
| postgresモードE2EのCI実行・実行頻度・実行者 | CIでは実行していない。運用は未定義 |
| 対応ブラウザ・端末の範囲 | テストは Chromium のデスクトップ設定のみ。サポート対象の定義は無い |
| 手動でのアクセシビリティ確認（スクリーンリーダー・キーボード操作） | 記録が無い |
| 残存バグの許容基準・受け入れ判定者・スケジュール | 未定義 |
| `e2e/debug-gantt-dom.spec.ts` の位置づけ | テスト一覧では「ガントチャートDOM構造のデバッグ」。回帰テストとして必須かは未確認 |
