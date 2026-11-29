---
type: document
title: "単体テスト計画書"
description: "Vitestによる単体テストの対象範囲・置き場所と命名・実行コマンド・環境・観点・開始終了基準と、現時点のテストファイル数をまとめる。"
tags: [ipa, 詳細設計, 単体テスト]
status: draft
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
    title: "vite.config.ts / server/vitest.config.ts / src/test/setup.ts / package.json / server/package.json / .husky/pre-push / .github/workflows/ci.yml / テストコード"
  - resource: "ローカル実行結果（2026-11-29、npm run test:run・npm --prefix server run test:run・npm run test:coverage）"
    title: "テストファイル数・テストケース数・カバレッジの実測値"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱のIPA準拠テンプレート「単体テスト計画書」（章立ての雛形）"
  - resource: "IPA 共通フレーム2013（SLCP-JCF2013） ソフトウェア適格性確認テストプロセス"
    title: "共通フレーム2013 ソフトウェア適格性確認テストプロセス"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:10:00Z }
---

## テスト目的・スコープ

共通の方針は [テスト実施方針書](test-policy.md) を参照。本書は単体テストだけを扱う。

| 項目 | 内容 |
| ---- | ---- |
| 目的 | 関数・ストア・コンポーネントが、単独で仕様どおりに動き、境界値・異常系で壊れないことを確かめる |
| 対象 | クライアント `src/` の純関数・Zodスキーマ・Zustandストア・Reactコンポーネント・ページ、サーバー `server/src/` のDBを使わないモジュール |
| 対象外 | 実ブラウザでの操作（[システムテスト計画書](system-test-plan.md)）、実PostgreSQLへの接続（[結合テスト計画書](integration-test-plan.md)） |
| 実行の単位 | クライアントとサーバーは別々のVitest設定で実行する（`vite.config.ts` の `test.exclude` に `server/**`） |

DataAdapter の契約テスト（`src/infrastructure/adapters/__tests__/`）は、クライアントの単体テストと同じコマンドで走るが、
観点は [結合テスト計画書](integration-test-plan.md) で扱う。

## テスト対象モジュール一覧

### 置き場所と命名

| 項目 | 規則 | 出どころ |
| ---- | ---- | -------- |
| 置き場所 | 対象モジュールと同じ階層の `__tests__/`（コロケーション） | [アーキテクチャ](../architecture.md) |
| ファイル名（クライアント） | `*.test.ts`（ロジック）・`*.test.tsx`（コンポーネント・フック） | 実装 |
| ファイル名（サーバー） | `src/**/*.test.ts` だけを拾う | `server/vitest.config.ts` の `include` |
| 除外 | `node_modules`・`e2e/`・`e2e-postgres/`・`server/`（クライアント側の設定） | `vite.config.ts` |
| テストケース名 | 日本語で振る舞いを書く | 実装の慣行 |

### 現時点のテストファイル数

2026-11-29 に数えた値。数え方は
`find src -type f \( -name '*.test.ts' -o -name '*.test.tsx' \)` と `find server/src -type f -name '*.test.ts'`。
テストケース数は同日のローカル実行（全件パス）の結果である。

| 区分 | 場所 | テストファイル数 | テストケース数 | 一覧 |
| ---- | ---- | ---------------: | -------------: | ---- |
| ストア | `src/stores/__tests__/` | 31 | 611 | [テスト一覧: ストア](../reference/architecture/tests-stores.md) |
| フィーチャー | `src/features/*/{utils,components,pages,api}/__tests__/` | 86 | 1,130 | [テスト一覧: フィーチャー](../reference/architecture/tests-features.md) |
| 共有レイヤー | `src/shared/{types,utils,components,hooks,data}/__tests__/` | 80 | 1,326 | [テスト一覧: 共有レイヤー](../reference/architecture/tests-shared.md) |
| インフラ | `src/infrastructure/{adapters,storage,validation}/__tests__/` | 11 | 248 | [テスト一覧: インフラ・サーバー](../reference/architecture/tests-infra-server.md) |
| その他 | `src/__tests__/`（`index-css-tokens.test.ts`） | 1 | 4 | — |
| **クライアント計** | `src/` | **209**（`.test.ts` 144・`.test.tsx` 65） | **3,319** | — |
| サーバー（単体） | `server/src/{auth,audit,notifications,external-tools,daily-records,routes/entities}/__tests__/` | 15 | 142 | [テスト一覧: インフラ・サーバー](../reference/architecture/tests-infra-server.md) |
| サーバー（統合） | `server/src/__tests__/integration/` | 2 | 130 | [結合テスト計画書](integration-test-plan.md) |
| **サーバー計** | `server/src/` | **17** | **272** | — |

- インフラの11ファイル・248件には、DataAdapter 関連の4ファイル・59件を含む
- サーバー（単体）の142件は、サーバー計272件から統合テスト130件を引いた値
- 個々のテストファイルの対象と反証ケースは上の一覧に記録している。本書には書き写さない

共有レイヤーの内訳（ファイル数）: `shared/utils` 41、`shared/types` 20、`shared/components` 12、`shared/hooks` 5、`shared/data` 2。

## テスト技法

| 技法・観点 | 内容 | 出どころ |
| ---------- | ---- | -------- |
| 仕様に基づくテスト | 純関数（集計・丸め・年度月変換・EVMなど）の入出力を検証する | テスト一覧 |
| 境界値・異常系 | 上限・下限・空入力・定義外の値・不正な形式を拒否することを検証する | `CLAUDE.md`「反証しながら実装する」 |
| 反証ケース | 「こうはならない」ことを明示的にテストする。テスト一覧に**反証**として記録する | [アーキテクチャ](../architecture.md) |
| 「起きないこと」のテストの採用条件 | 製品側の修正を一時的に無効化して、落ちることを確かめてから採用する | [開発パターン集](../development-patterns.md) §10 |
| スキーマの後方互換 | 新フィールドの無い旧データがパースできることを検証する | [開発パターン集](../development-patterns.md) §5 |
| ストア | 楽観的更新と失敗時のロールバック、カスケード削除、月次締めのガードを検証する | [テスト一覧: ストア](../reference/architecture/tests-stores.md) |
| コンポーネント | Testing Library で、ロール・ラベルを手がかりに利用者の操作として検証する | テストコード |
| テストダブル | 外部（`fetch`・DB・時刻）は Vitest の `vi.fn`・`vi.mock` で置き換える | テストコード |

分岐網羅・条件網羅などのホワイトボックス技法を、網羅基準として定めた記述は無い。
jsdom の制約やクエリの選び方などの落とし穴は [テスト・E2Eの問題事例](../reference/patterns/pitfalls-testing.md) を参照。

## テストカバレッジ目標

| 項目 | 値 | 出どころ |
| ---- | -- | -------- |
| 目標 | 80%（暫定・要調整）。行・分岐などの種別は書かれていない | `project-config.md` §6 |
| 計測手段（クライアント） | `npm run test:coverage`（provider: v8、reporter: text・html） | `vite.config.ts` |
| 出力先 | `testreport/coverage/`（Git 管理外） | `vite.config.ts`・`.gitignore` |
| 計測から除くもの | `node_modules/`・`src/test/`・`e2e/`・`e2e-postgres/`・`server/` | `vite.config.ts` |
| 閾値の強制 | **未設定**（`coverage.thresholds` なし。下回ってもコマンドは失敗しない） | `vite.config.ts` |
| CI での計測 | **していない** | `.github/workflows/ci.yml` |
| サーバー側 | カバレッジの設定が無い（**未定義**） | `server/vitest.config.ts` |

参考として、2026-11-29 にローカルで `npm run test:coverage` を実行したときのクライアント全体の値を示す（目標ではなく実測値）。

| Statements | Branches | Functions | Lines |
| ---------: | -------: | --------: | ----: |
| 87.77% | 77.33% | 83.63% | 88.87% |

## テスト環境・ツール

| 項目 | クライアント | サーバー |
| ---- | ------------ | -------- |
| テストランナー | Vitest 5.1.2 | Vitest 5.1.2 |
| 実行環境 | jsdom 27.4.0 | node |
| 補助ライブラリ | `@testing-library/react` 16.3.3・`@testing-library/user-event` 14.6.13・`@testing-library/jest-dom` 8.0.0 | — |
| グローバルAPI | `globals: true`（`describe`・`it`・`expect` を import なしで使える） | 各テストで `vitest` から import |
| セットアップ | `src/test/setup.ts`（下表） | 設定ファイルの `env` でダミーの環境変数を与える |
| CSS | 有効（`css: true`） | — |
| パスエイリアス | `@` → `src` | `@` → `../src`（Vitest 用に明示） |
| Docker | 不要 | 単体テストだけなら不要。`npm --prefix server run test:run` は統合テストも走らせるため**必要** |

`src/test/setup.ts` が用意するもの:

| 対象 | 内容 |
| ---- | ---- |
| `localStorage` | メモリ上のモック。**各テストの前に空にする** |
| `crypto.randomUUID` | UUID v4 形式の文字列を返す模擬実装 |
| `ResizeObserver`・`scrollIntoView`・pointer capture | jsdom に無いAPIの空実装（cmdk・Radix 用） |
| `matchMedia` | 常に `matches: false`（ライトモード） |
| `Blob.prototype.text` | jsdom に無いため `FileReader` で補う（CSV取込のテスト用） |
| マッチャ | `@testing-library/jest-dom/vitest` |

### 実行コマンド

| 目的 | コマンド |
| ---- | -------- |
| クライアントを1回実行 | `npm run test:run` |
| クライアントを watch 実行 | `npm run test` |
| クライアントのカバレッジ | `npm run test:coverage` |
| 一部だけ実行 | `npx vitest run <パス>`（例: `npx vitest run src/stores`） |
| サーバーを1回実行（統合テストを含む） | `npm --prefix server run test:run` |
| サーバーを watch 実行 | `npm --prefix server run test` |

### 自動実行

| 時点 | 実行されるもの | 出どころ |
| ---- | -------------- | -------- |
| push 前 | クライアントの `npm run test:run` | `.husky/pre-push` |
| PR・main への push | `ci` の `client` ジョブ（クライアント）と `server` ジョブ（サーバー） | `.github/workflows/ci.yml` |

## テストデータ方針

| 方針 | 内容 |
| ---- | ---- |
| テストごとに独立させる | `localStorage` はテストごとに空になる。ストアはテスト内で初期状態へ戻す |
| データはテストコード内で作る | 外部ファイル・本番データを読まない |
| idは完全なUUID形式 | Zodの検証（`z.guid()`）を通る形にする。不正なidは空データへのフォールバックを招く（[テスト・E2Eの問題事例](../reference/patterns/pitfalls-testing.md)） |
| 年度・月を固定する | 月次データのキーは暦月 `"YYYY-MM"`。現在日時に依存するテストは時刻を固定する |
| サーバーの環境変数 | テスト専用のダミー値（`server/vitest.config.ts`）。実際の秘密情報は使わない |

## 合格基準

| 基準 | 値 | 出どころ |
| ---- | -- | -------- |
| テスト失敗数 | 0件（全件パス） | `.agents/quality-gates.md` |
| カバレッジ | 目標値（80%〈暫定・要調整〉）を下回らない | `.agents/quality-gates.md`・`project-config.md` §6 |
| 静的解析のエラー | 0件 | `.agents/quality-gates.md` |
| CI | `client`・`server` ジョブが成功（main の必須チェック） | ブランチ保護 |
| 残存バグの許容 | 未定義 | — |

### 開始基準

- `npm ci` が済んでいる（サーバーは `server/` でも `npm ci`）
- 対象の実装が型検査を通る（`tsc -b`）
- TDDで進める場合は、実装より先に失敗するテストを書く（`project-config.md` §6 の `TDD: yes`）

### 終了基準

- 上の合格基準を満たす
- 追加・変更したテストを、該当するテスト一覧（`docs/reference/architecture/tests-*.md`）へ1行で追記している
- 実行コマンドと結果（pass/fail 件数）を報告に添えている（`AGENTS.md`）

## 実施スケジュール

工程としての日程は定義されていない。単体テストは変更のたびに自動で走る（push 前のフック、PR・main への push のCI）。

## 未確定事項

| 項目 | 状況 |
| ---- | ---- |
| カバレッジ目標の確定値と種別（行／分岐） | 「80%（暫定・要調整）」のまま。閾値の強制は未設定 |
| サーバー側のカバレッジ目標と計測 | 未定義 |
| モジュール別のカバレッジ目標 | 未定義 |
| 網羅基準（分岐網羅・条件網羅など） | 未定義 |
| 残存バグの許容基準 | 未定義 |
| 実施スケジュール・担当者 | リポジトリから読み取れない |
| `msw` の用途 | `package.json` の devDependencies にあるが、`src/` のテストからの import は見つからなかった |
