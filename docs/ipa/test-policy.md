---
type: document
title: "テスト実施方針書（共通）"
description: "テストレベルの定義とこのリポジトリでの対応、反証テストの方針、テストデータ・実行環境・合否基準・CIでの実行を、設定ファイルから読み取れる事実としてまとめる。"
tags: [ipa, テスト共通, テスト, 方針]
status: draft
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
    title: "vite.config.ts / server/vitest.config.ts / playwright.config.ts / playwright.postgres.config.ts / docker-compose.e2e.yml / .github/workflows/ / .husky/ / .agents/quality-gates.md / project-config.md"
  - resource: "GitHub ブランチ保護設定（main、2026-11-29 に gh api で取得）"
    title: "必須ステータスチェック"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱のIPA準拠テンプレート「テスト実施方針書（共通）」（章立ての雛形）"
  - resource: "IPA 共通フレーム2013（SLCP-JCF2013）"
    title: "共通フレーム2013"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:10:00Z }
---

## テスト工程の位置づけ

動いている実装から起こした、全テスト工程に共通する方針書。工程ごとの計画は次の3文書に分ける。

| 文書 | 対象 |
| ---- | ---- |
| [単体テスト計画書](unit-test-plan.md) | Vitest による関数・ストア・コンポーネント単位のテスト |
| [結合テスト計画書](integration-test-plan.md) | DataAdapter の契約テストと、実PostgreSQLに対するサーバーの統合テスト |
| [システムテスト計画書](system-test-plan.md) | Playwright によるブラウザE2E（localモード・postgresモード）とアクセシビリティ検査 |

静的解析（lint・型検査・依存方向）はテストの前段として扱う。内容は [開発方針書](development-policy.md) を参照。

### テストレベルとこのリポジトリでの対応

| レベル | 定義（このリポジトリでの意味） | 手段 | 置き場所 |
| ------ | ---- | ---- | -------- |
| 単体 | 1つの関数・ストア・コンポーネントを、外部（ブラウザ・サーバー・DB）なしで検証する | Vitest 5＋Testing Library（jsdom）。サーバーは Vitest（node） | `src/**/__tests__/*.test.ts(x)`、`server/src/**/__tests__/*.test.ts` |
| 結合（内部） | 永続化の抽象 `DataAdapter` の2実装（local／postgres API）が同じ契約を満たすことを検証する | Vitest。共通の契約テスト関数を2実装へ適用 | `src/infrastructure/adapters/__tests__/` |
| 結合（サーバー×DB） | APIサーバーのルート・認可・DB制約を、実PostgreSQLに対して検証する | Vitest＋Testcontainers（`postgres:16-alpine`） | `server/src/__tests__/integration/` |
| システム | 実ブラウザで画面を操作し、業務の流れと永続化までを通しで検証する | Playwright（Chromium）。localモードと postgresモード | `e2e/`、`e2e-postgres/` |
| アクセシビリティ | 画面と主要ダイアログが WCAG 2.1 A/AA の自動検査で違反0件であることを検証する | `@axe-core/playwright` | `e2e/a11y.spec.ts`、`e2e-postgres/daily-records.spec.ts` の一部 |

```mermaid
flowchart LR
    S[静的解析<br>Biome・tsc・depcruise] --> U[単体<br>Vitest]
    U --> I[結合<br>契約テスト・Testcontainers]
    I --> E[システム<br>Playwright local / postgres]
    E --> A[アクセシビリティ<br>axe]
```

## 目的

- 仕様どおりに動くことに加え、**境界値・異常系・想定外入力で壊れないこと**を確かめる（`CLAUDE.md`「反証しながら実装する」）
- 単体テスト（モック）では出ない不具合を、実ストレージ・実ブラウザ・実PostgreSQLで検出する
  （[開発パターン集](../development-patterns.md) §10「分野を問わず効く教訓」）
- 完了の主張を証拠（テスト出力・実行コマンドと結果）で裏づける（`AGENTS.md`）

## スコープ（対象・対象外）

| 区分 | 内容 |
| ---- | ---- |
| 対象 | クライアント（`src/`）、APIサーバー（`server/`）、両モード（local／postgres）の画面操作 |
| 自動テストがあるもの | 単体・結合・システム（機能・業務シナリオ）・アクセシビリティ・依存の脆弱性検査（`npm audit`）・CodeQL |
| 自動テストが無いもの | 性能（負荷）テスト、可用性（障害注入）テスト、Chromium 以外のブラウザ、実機のモバイル端末 |
| 対象外 | 外部サービス（Jira・Asana・Backlog・チャットツール）の実環境への疎通。テストでは模擬する |

## テストアプローチ

### 技法と観点

| 観点 | 方針 | 出どころ |
| ---- | ---- | -------- |
| TDD | 有効（`project-config.md` §6 の `TDD: yes`） | `project-config.md` |
| 反証ケース | 正しさの確認に加え、破ろうとするテストを併記する。テスト一覧に**反証**として記録する | `CLAUDE.md`、[アーキテクチャ](../architecture.md) |
| 「起きないこと」のテスト | 製品側の修正を一時的に無効化し、**テストが落ちることを確認してから**採用する | [開発パターン集](../development-patterns.md) §10 |
| 契約テスト | 実装が複数あるインターフェースは、共通のテスト関数を各実装へ適用する | `src/infrastructure/adapters/__tests__/adapter-contract.ts` |
| 実DBでの回帰防止 | モック多用の単体テストで検出できなかった実バグは、実PostgreSQLの統合テストで固定する | `server/src/__tests__/integration/full-stack.integration.test.ts` の冒頭コメント |
| 権限 | メニューを隠すだけにせず、そのロールで実際に画面を開くE2Eを置く | [開発パターン集](../development-patterns.md) §10 |
| 新しいAPIルート | 統合テストを伴う（レビューで必ず確認する項目） | `REVIEW.md` |
| 新しい画面・ダイアログ | `e2e/a11y.spec.ts` の対象リストへ追加する | [開発パターン集](../development-patterns.md) §9 |

テストを書くときの落とし穴は [テスト・E2Eの問題事例](../reference/patterns/pitfalls-testing.md) にまとめている。

### 自動化方針

すべてのテストレベルを自動テストとして持つ。手動テストの手順書・記録は、リポジトリには無い。

### テストデータ

| レベル | データの用意 | 出どころ |
| ------ | ------------ | -------- |
| 単体（クライアント） | テストごとに `localStorage` のモックを空にする。`crypto.randomUUID`・`matchMedia`・`ResizeObserver` などは模擬実装 | `src/test/setup.ts` |
| 単体（サーバー） | ダミーの環境変数（DB接続先・JWT鍵など）を Vitest の設定で与える。DBへは接続しない | `server/vitest.config.ts` |
| 結合（契約） | local 実装は `localStorage` モック、postgres API 実装はメモリ上の `fetch` フェイク | `src/infrastructure/adapters/__tests__/` |
| 結合（サーバー×DB） | テスト実行ごとにコンテナを起動し、Drizzle のマイグレーションを適用した空のDBを使う | `server/src/__tests__/integration/` |
| システム（local） | `localStorage` の単一キー `resource-manager-data` へ `page.evaluate()` でシードを書き込む。idは `0-9a-f` だけの完全なUUID形式にする | `project-config.md` §8、[開発パターン集](../development-patterns.md) §8 |
| システム（postgres） | 使い捨てDBへマイグレーションを適用し、5ロールの利用者をCLIで作る。業務データはテスト内で画面・APIから作る | `e2e-postgres/global-setup.ts` |

本番データ・個人情報はテストに使わない（テストデータはすべてリポジトリ内のコードで生成する）。

### 実行環境

| レベル | 環境 | Docker | コマンド |
| ------ | ---- | ------ | -------- |
| 単体（クライアント） | Node.js 22以上・jsdom | 不要 | `npm run test:run` |
| 単体・結合（サーバー） | Node.js 22以上・node 環境。統合テストは Testcontainers | **必要**（統合テスト） | `npm --prefix server run test:run` |
| 結合（契約） | クライアントの単体テストと同じ実行に含まれる | 不要 | `npm run test:run` |
| システム（local） | Chromium、Vite 開発サーバー（既定 `http://localhost:5173`、`E2E_PORT` で変更可） | 不要 | `npm run e2e` |
| システム（postgres） | Chromium、APIサーバー（ポート3101）、Vite（ポート5373）、PostgreSQL 16（ポート55432・tmpfs） | **必要** | `npm run e2e:postgres` |

### CI での実行

| ワークフロー（ジョブ） | 実行するもの | 起動条件 | main の必須チェック |
| ---------------------- | ------------ | -------- | ------------------- |
| `ci`（`client`） | `biome ci`・`npm run test:run`・`npm run depcruise`・`npm run build` | PR・main への push・手動 | 必須 |
| `ci`（`server`） | `npm run build`・`npm run depcruise`・`npm run test:run`（統合テストを含む） | 同上 | 必須 |
| `e2e`（`playwright`） | `npm run e2e`（localモード・Chromium） | 同上 | 必須 |
| `security-audit`（`audit-client`・`audit-server`） | `npm ci`・`npm audit --audit-level=high` | PR・main への push・手動・毎週月曜 00:00 UTC | 必須 |
| `CodeQL`（`analyze`） | CodeQL（`security-and-quality`） | main 向けPR・main への push・手動・毎週火曜 00:00 UTC | 必須 |

- postgresモードのE2E（`npm run e2e:postgres`）は**CIでは実行していない**（`.github/workflows/e2e.yml` のコメント。手元で実行する）
- カバレッジ計測（`npm run test:coverage`）は**CIでは実行していない**
- CI上のE2Eは失敗時に2回まで再試行し、ワーカー数は1。失敗時は `playwright-report/` と `test-results/` を7日間保存する
  （`playwright.config.ts`・`.github/workflows/e2e.yml`）
- push 前のローカルフックでもクライアントの単体テストが走る（`.husky/pre-push`）

## 品質目標

設定ファイルか `project-config.md` に書かれている値だけを示す。

| 指標 | 目標値 | 測定方法 | 出どころ |
| ---- | ------ | -------- | -------- |
| テスト失敗数 | 0件 | 各テストコマンドの結果 | `.agents/quality-gates.md` |
| 静的解析のエラー | 0件（新規0件） | `biome ci`・`tsc -b`・`depcruise` | 同上 |
| テストカバレッジ | 80%（暫定・要調整）。行・分岐などの種別は書かれていない | `npm run test:coverage`（v8。出力は `testreport/coverage/`） | `project-config.md` §6 |
| アクセシビリティ | WCAG 2.1 AA（目標）。自動検査の違反0件 | `e2e/a11y.spec.ts`（タグ `wcag2a`・`wcag2aa`・`wcag21a`・`wcag21aa`） | `project-config.md` §7、テストコード |
| 依存の脆弱性 | high 以上が0件 | `npm audit --audit-level=high` | `.github/workflows/security-audit.yml` |
| バグ密度・残存バグ上限 | 未定義 | — | — |
| 性能・可用性 | 未定義 | — | — |

カバレッジの閾値は `vite.config.ts` に設定していない（`coverage.thresholds` なし）ため、目標を下回ってもコマンドは失敗しない。
サーバー側（`server/vitest.config.ts`）にはカバレッジの設定自体が無い。

## 体制・役割

担当者の割り当てはリポジトリから読み取れない。読み取れるのは、仕組みとしての役割分担だけである。

| 役割 | 担う主体 | 責務 | 出どころ |
| ---- | -------- | ---- | -------- |
| テストの作成・保守 | 実装した人（またはAIエージェント） | 実装と同じ変更の中でテストとテスト一覧を更新する | `AGENTS.md`、[アーキテクチャ](../architecture.md) |
| 自動判定 | Git フック・GitHub Actions | 上の表のチェックを実行し、失敗したらマージを止める | `.husky/`・`.github/workflows/` |
| レビュー | `/code-review`（AI）と人 | テストの有無・受け入れ基準との対応を確認する | [開発方針書](development-policy.md) |
| ゲートの承認 | 人 | 自動通過しないときの判断 | `.agents/quality-gates.md` |

## 開始基準・終了基準

### 開始基準

| 基準 | 確認方法 |
| ---- | -------- |
| 依存がロックファイルどおりに入っている | `npm ci`（クライアント・サーバー） |
| 静的解析が通っている | `npm run check`・`tsc -b`・`npm run depcruise` |
| （Docker が要るテスト）Docker が起動している | `docker info` |
| （E2E）Chromium が入っている | `npx playwright install chromium` |
| 着手前に、pass/fail を返すチェックを決めている | `AGENTS.md`「検証手段を先に用意する」 |

### 終了基準

| 基準 | 出どころ |
| ---- | -------- |
| テストが全件パスしている | `.agents/quality-gates.md` |
| カバレッジが目標値を下回っていない | 同上 |
| 静的解析のエラーが0件 | 同上 |
| 実装ゲート・検証ゲートでは、実アプリでの動作確認（`/verify` またはE2E）を証拠に含める | 同上 |
| 実行コマンドと結果（pass/fail 件数）を報告に添える | `AGENTS.md` |
| main の必須チェック6件が成功している | ブランチ保護 |

上を満たせば自動通過、満たさなければ人の判断を仰ぐ（`.agents/quality-gates.md`）。残存バグの扱い（重大度別の許容件数など）は定義されていない。

### テスト結果の置き場所

| 種別 | 置き場所 | Git 管理 |
| ---- | -------- | -------- |
| カバレッジ（HTML） | `testreport/coverage/` | 対象外 |
| E2Eレポート（local） | `playwright-report/`・`test-results/` | 対象外 |
| E2Eレポート（postgres） | `testreport/e2e-postgres/` | 対象外 |
| 人が読む要約 | `output/reports/test/` | `project-config.md` §6.1 では管理対象 |

## 未確定事項

| 項目 | 状況 |
| ---- | ---- |
| カバレッジ目標の確定値と種別（行／分岐） | `project-config.md` §6 に「80%（暫定・要調整）」とあるだけ。閾値の機械的な強制は無い |
| サーバー側のカバレッジ計測 | 設定が無い |
| バグ密度・残存バグ上限などの定量基準 | 未定義 |
| 性能・負荷・可用性のテスト方針と目標値 | 未定義（自動テストも無い） |
| テスト体制（担当者・承認者の割り当て） | リポジトリから読み取れない |
| テスト実施スケジュール | 工程としての日程は定義されていない（PR・push ごと、および週次の定期実行のみ） |
| postgresモードE2EのCI実行 | 実行していない。必須チェックにも入っていない |
| 対応ブラウザの範囲 | テストは Chromium のみ。サポート対象ブラウザの定義は無い |
| 手動テストの要否 | 手順書・記録が無い |
