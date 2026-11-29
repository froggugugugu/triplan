---
type: document
title: "開発方針書（コーディング規約）"
description: "言語・フォーマッタ・リンタの設定、命名とレイヤー依存の規約、Git運用・レビュー・品質ゲートを、設定ファイルから読み取れる事実としてまとめる。"
tags: [ipa, 詳細設計, 実装, コーディング規約]
status: draft
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
    title: "biome.json / tsconfig*.json / .dependency-cruiser.cjs / .husky/ / package.json / .github/workflows/ / release-please-config.json / AGENTS.md / REVIEW.md / project-config.md"
  - resource: "GitHub ブランチ保護設定（main、2026-11-29 に gh api で取得）"
    title: "必須ステータスチェックとプルリクエストの条件"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱のIPA準拠テンプレート「開発方針書（コーディング規約）」（章立ての雛形）"
  - resource: "IPA 共通フレーム2013（SLCP-JCF2013） ソフトウェア構築プロセス"
    title: "共通フレーム2013 ソフトウェア構築プロセス"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:10:00Z }
---

## この文書の位置づけ

動いている実装と設定ファイルから起こした開発方針書。規約の**要約と出どころ**だけを置き、
パターンの詳細・過去の問題事例は [開発パターン集](../development-patterns.md) と
`docs/reference/patterns/` 配下へ渡す。テストの方針は [テスト実施方針書](test-policy.md) を参照。

## 開発環境・ツール

### 言語・フレームワーク

| 区分 | 採用 | 出どころ |
| ---- | ---- | -------- |
| ランタイム | Node.js 22以上・npm 11以上 | `package.json`・`server/package.json` の `engines`、`.nvmrc`（`22`） |
| 言語 | TypeScript 5.9.3（クライアント・サーバー共通） | `package.json`・`server/package.json` |
| モジュール形式 | ESM（`"type": "module"`） | `package.json` |
| クライアント | React 19・Vite 7・Tailwind CSS 4・Zustand 5 ほか | [プロジェクト情報](../project.md) の技術スタック |
| サーバー | Fastify 5・Drizzle ORM・PostgreSQL 16 | 同上 |

クライアント（リポジトリ直下）とサーバー（`server/`）は**別々の `package.json` と `package-lock.json`** を持つ
（npm workspaces にはしていない。`vite.config.ts` のコメント）。

### TypeScript コンパイラ設定

| 設定 | クライアント（`tsconfig.app.json`） | サーバー（`server/tsconfig.json`） |
| ---- | ---- | ---- |
| `strict` | true | true |
| `noUnusedLocals` / `noUnusedParameters` | true | true |
| `noUncheckedIndexedAccess` | true | true |
| `noFallthroughCasesInSwitch` | true | true |
| `erasableSyntaxOnly` | true（`enum` など実行時コードを生む構文は使えない） | true |
| `verbatimModuleSyntax` | true（型の import は `import type`） | true |
| `noUncheckedSideEffectImports` | true | true |
| `target` | ES2022 | ES2022 |
| パスエイリアス | `@/*` → `./src/*` | `@/*` → `../src/*` |
| 型検査の対象 | `src` | `src/**/*.ts` と `../src/shared/types`・`../src/shared/utils`（`__tests__` は除外） |

- サーバーの型検査はクライアントの `src/shared/types`・`src/shared/utils` を含む。共有の純関数を変えたら
  `npm --prefix server run build` も通す
- 型検査コマンド: クライアント `tsc -b`（`npm run build` の前半）、サーバー `npm --prefix server run build`

### ビルド・開発コマンド

コマンドの全表は [プロジェクト情報](../project.md) の「コマンド」を正とする。

### バージョン管理（ブランチ戦略）

| 項目 | 内容 | 出どころ |
| ---- | ---- | -------- |
| 既定ブランチ | `main` | ワークフローの `on.push.branches` |
| main への直接 push | 必須チェック・会話の解決・直線履歴が条件。強制 push と削除は不可 | ブランチ保護（下表） |
| コミット規約 | Conventional Commits（`<type>: <日本語の簡潔な説明>`）。1コミット1プレフィックス | `.agents/rules/git-conventions.md` |
| PR タイトル | コミットと同じ規約 | 同上 |
| リリース | release-please が main への push からリリースPR（バージョン更新・CHANGELOG）を作り、そのマージでタグと GitHub Release を作る | `.github/workflows/release-please.yml`・`release-please-config.json` |
| イメージ公開 | GitHub Release の公開で `triplan-web`・`triplan-server` を ghcr.io へ公開 | `.github/workflows/docker-publish.yml` |
| 依存更新 | Dependabot の週次PR（月曜 09:00 JST。パッチ・マイナーは1PRにまとめる）経由に一本化 | `.github/dependabot.yml` |

release-please の設定:

- `release-type: node`。`server/package.json` の `version` も同時に更新する（`extra-files`）
- CHANGELOG に出る種別は `feat`・`fix`・`perf`。`refactor`・`docs`・`test`・`build`・`ci`・`chore` は非表示
- バージョン変化: `feat` は minor、`fix` は patch、`feat!` または `BREAKING CHANGE` は major
  （`.agents/rules/git-conventions.md`）

main のブランチ保護（2026-11-29 時点の設定値）:

| 設定 | 値 |
| ---- | -- |
| 必須ステータスチェック | `client`・`server`・`audit-client`・`audit-server`・`playwright`・`analyze` |
| ブランチを最新にしてからマージ（strict） | 有効 |
| 必須の承認レビュー数 | 0 |
| 会話（レビューコメント）の解決 | 必須 |
| 直線履歴 | 必須 |
| 強制 push・ブランチ削除 | 不可 |
| 管理者への強制（enforce admins） | 無効 |

## コーディング規約

### フォーマット（Biome）

`biome.json` の設定値。クライアントとサーバーで同じ設定を使う（`server/` に個別の `biome.json` は無い）。

| 項目 | 値 |
| ---- | -- |
| インデント | スペース2 |
| 引用符 | シングルクォート |
| セミコロン | 必要な箇所だけ（`asNeeded`） |
| import の並び | 自動整列（`organizeImports: on`） |
| 対象外 | `node_modules`・`dist`・`.claude/workflows`・Markdown・YAML |
| `.gitignore` の尊重 | 有効（`vcs.useIgnoreFile`） |

### 命名規則

設定で強制されるものと、実装から観察できる慣行を分けて示す。

| 対象 | 規則 | 根拠 |
| ---- | ---- | ---- |
| Reactコンポーネントのファイル | PascalCase（例: `ProjectDialog.tsx`） | 実装の慣行（`src/features/*/components/`・`pages/`） |
| それ以外のファイル | kebab-case（例: `assignment-store.ts`・`budget-utils.ts`） | 実装の慣行（`src/stores/`・`src/shared/utils/`） |
| ストア | `<名前>-store.ts`、フックは `use<Name>Store` | [開発パターン集](../development-patterns.md) §1 |
| Zodスキーマと型 | `XxxSchema` と `type Xxx = z.infer<...>`、派生は `CreateXxxSchema`・`UpdateXxxSchema` | 同 §5 |
| 単体テスト | 対象と同じ階層の `__tests__/` に `*.test.ts` / `*.test.tsx` | `vite.config.ts`・実装 |
| E2Eテスト | `e2e/`・`e2e-postgres/` に `*.spec.ts` | `playwright*.config.ts` |

命名を機械的に検査する専用ルールは設定していない（Biome の `recommended` に含まれる範囲のみ）。

### ディレクトリとレイヤーの依存方向

構成の概観は [アーキテクチャ](../architecture.md) を参照。依存方向は dependency-cruiser で検査する。

| ルール名 | 内容 | 重大度 | 設定ファイル |
| -------- | ---- | ------ | ------------ |
| `no-cross-feature-imports` | `features/X` → `features/Y` の直接依存 | warn | `.dependency-cruiser.cjs` |
| `no-shared-to-features` | `shared` → `features` | error | 同上 |
| `no-infrastructure-to-features` | `infrastructure` → `features` | error | 同上 |
| `no-stores-to-features` | `stores` → `features` | error | 同上 |
| `no-lib-to-app-layers` | `lib` → `features`・`shared`・`stores`・`infrastructure` | error | 同上 |
| `no-circular` | 循環依存 | error | 同上・`server/.dependency-cruiser.cjs` |
| `server-no-access-to-src-non-shared` | `server/` → `src/shared/types`・`src/shared/utils` 以外の `src/` | error | `server/.dependency-cruiser.cjs` |

- 実行: `npm run depcruise`（クライアント）、`npm --prefix server run depcruise`（サーバー）
- feature 間で機能を共有したくなったら、コアを `shared/` へ移して feature 側をリエクスポートにする
  （[アーキテクチャ](../architecture.md)）

### 実装上の規約（要約）

| 分野 | 規約 | 詳細 |
| ---- | ---- | ---- |
| 状態管理 | Zustandのセレクタ内で配列・オブジェクトを新規生成しない（`useMemo` で派生する）。他ストアは `getState()` で参照する | [開発パターン集](../development-patterns.md) §1 |
| 永続化 | UI状態は `persist`、業務データは `jsonStorage`／`DataAdapter` 経由の楽観的更新 | 同 §1.3、[永続化](../reference/project/persistence.md) |
| 数値精度 | WBS工数は0.05刻み、アサイン配分は0.01刻み。浮動小数点は誤差を許容して比較する | 同 §3 |
| 年度月 | 月次データのキーは暦月 `"YYYY-MM"`。年度月との変換は `src/shared/types/database.ts` の関数を使う | 同 §4 |
| スキーマ変更 | 新フィールドは `optional` で追加する。`.default()` は原則使わない | 同 §5、[データモデル](../data-model.md) |
| 数値入力 | `NumericInput` を使う。`type="number"` は使わない | [数値入力とUI規約](../reference/patterns/numeric-input-ui.md) |
| 色・テーマ | セマンティックカラーか `dark:` を使い、色値を直書きしない。ダークモード対応は必須 | [デザインシステム](../reference/patterns/design-system.md) |
| AG Grid | 列定義はメモ化、`valueSetter` で `Number()` 変換、`cellRenderer` は `data` 未定義を考慮 | [開発パターン集](../development-patterns.md) §2 |

### コメント規約

コメントの書式を定めた設定・文書は無い。実装では、設定ファイルやテストの冒頭に
「なぜそうしているか」（経緯・落とし穴）を日本語で書く慣行がある（例: `vite.config.ts`・`playwright.config.ts`・
`.github/workflows/ci.yml`）。

### 禁止事項

| 禁止事項 | 検出・強制の手段 | 出どころ |
| -------- | ---------------- | -------- |
| フックをトップレベル以外で呼ぶ | Biome `useHookAtTopLevel`（error） | `biome.json` |
| `git commit --no-verify`・`git push --no-verify` | 規約（フックを迂回しない） | `AGENTS.md`・`.agents/rules/git-conventions.md` |
| `--force` 付きの push | 規約（原則禁止）＋ブランチ保護（main は強制 push 不可） | 同上 |
| `.env`・秘密鍵・`*.pem` のコミット | 規約 | `AGENTS.md` |
| 循環依存、レイヤーを逆流する import | dependency-cruiser（error） | `.dependency-cruiser.cjs` |
| `localStorage` への機密情報の保存、安全でないHTML挿入 | 規約 | `project-config.md` §10 |
| 過去に踏んだアンチパターン | 分野別の事例集 | [開発パターン集](../development-patterns.md) §10 |

## 静的解析

### 使用ツールと実行タイミング

| ツール | 検査内容 | コミット前 | push 前 | CI |
| ------ | -------- | ---------- | ------- | -- |
| Biome 2.6.8 | lint・フォーマット・import 整列 | `lint-staged`: `biome check --write`（ステージ済みファイル） | `npm run check`（`biome check --write .`） | `biome ci .`（書き込みなし） |
| TypeScript 5.9.3 | 型検査 | — | `npx tsc -b --noEmit` | `npm run build`（クライアント・サーバー） |
| dependency-cruiser 17.4.3 | 依存方向・循環 | — | `npm run depcruise` | `npm run depcruise`（クライアント・サーバー） |
| CodeQL | セキュリティ・品質のクエリ（`security-and-quality`） | — | — | PR・main への push・毎週火曜 00:00 UTC |
| `npm audit` | 依存の既知脆弱性 | — | — | PR・main への push・毎週月曜 00:00 UTC |

- pre-push フックはクライアント側だけを検査する。サーバーの型検査・依存方向・テストは CI の `server` ジョブで検査する
  （`.husky/pre-push`・`.github/workflows/ci.yml`）
- `lint-staged` の対象拡張子は `js`・`ts`・`jsx`・`tsx`・`json`・`css`・`md`。Markdown は `biome.json` で対象外なので実際には検査されない

### 規約違反の重大度と対応基準

| 重大度 | 該当 | 対応 |
| ------ | ---- | ---- |
| error | Biome `recommended` の error、`useHookAtTopLevel`、型エラー、dependency-cruiser の error ルール | フック・CI が失敗する。修正するまでマージできない |
| warn | Biome `useExhaustiveDependencies`・`noExplicitAny`・`noArrayIndexKey`、dependency-cruiser `no-cross-feature-imports` | CI は失敗しない（`ci.yml` のコメント: 既知の警告はゲートしない） |
| 脆弱性 high 以上 | `npm audit --audit-level=high` | `audit-client`・`audit-server` ジョブが失敗する |
| 脆弱性 moderate 以下 | 同上 | ゲートしない（`security-audit.yml` に、開発CLI経由の moderate を受容している旨の記載あり） |

フックが失敗したときは、フックを無効化せず原因を直す（`.agents/rules/git-conventions.md`）。

## レビュー方針

| 項目 | 内容 | 出どころ |
| ---- | ---- | -------- |
| 人による承認 | ブランチ保護上の必須承認数は 0。会話の解決は必須 | ブランチ保護 |
| AIによるレビュー（ローカル） | `/code-review`（読取専用）。指摘を MUST / SHOULD / CONSIDER で分類し、MUST だけを必ず対応する | `CLAUDE.md`・`.agents/skills/code-review/SKILL.md` |
| AIによるレビュー（PR） | GitHub 上の Claude Code Review 向け基準。Important（動作を壊す誤り・データ漏えい・戻せない移行・受け入れ基準の未達など）と Nit（1レビュー5件まで）に分ける | `REVIEW.md` |
| 仕様との照合 | 完了直前に `verifier` エージェントで仕様照合を1回行う | `CLAUDE.md` |
| レビューで報告しないもの | CI が落とすもの（lint・整形・型エラー）、生成物、`output/`・`testreport/`・`docs/` | `REVIEW.md` |
| 必ず確認するもの | 新しいAPIルートに統合テストがあるか、ログに個人情報を含めていないか、`docs/` が実装に追随しているか、依存方向違反が無いか | `REVIEW.md` |
| 根拠の示し方 | 振る舞いに関する指摘は `file:line` で示す | `REVIEW.md` |
| 記録の残し方 | レビュー結果の要約は `output/reports/review/` | `.agents/quality-gates.md` |
| PR の書式 | 概要・変更内容・スクリーンショット | `.github/pull_request_template.md` |

`.github/workflows/` の `claude-review.yml.template` などは `.template` のままで、ワークフローとしては動いていない。

## 品質ゲート

### コミット前・push 前・マージ前・リリース前

| 時点 | 必須チェック | 手段 |
| ---- | ------------ | ---- |
| コミット前 | ステージ済みファイルの Biome check（自動修正あり） | `.husky/pre-commit` → `npx lint-staged` |
| push 前 | Biome check、型検査、単体テスト、依存方向 | `.husky/pre-push` → `npm run check && npx tsc -b --noEmit && npm run test:run && npm run depcruise` |
| マージ前（PR） | `client`（lint・単体テスト・依存方向・ビルド）、`server`（型検査・依存方向・統合テスト）、`audit-client`・`audit-server`、`playwright`（localモードE2E）、`analyze`（CodeQL） | ブランチ保護の必須チェック |
| リリース前 | 専用のチェックは定義されていない（release-please のリリースPRも上の必須チェックを通る） | `.github/workflows/release-please.yml` |

### 工程の品質ゲート

`.agents/quality-gates.md` が定める通過基準:

- テストが全件パスしていること
- カバレッジが目標値（`project-config.md` §6: 80%〈暫定・要調整〉）を下回っていないこと
- 静的解析のエラーが0件であること
- 通過の根拠は証拠（テスト出力・コマンドの戻り値・スクリーンショット）で示すこと

### ドキュメント更新の責務

| 対象 | 更新する人 | 規則 |
| ---- | ---------- | ---- |
| `project-config.md` §1・§4〜§10・§12・§13、`constitution.md`、`input/requirements/` | 人 | AIは書き換えない |
| `project-config.md` §2・§3・§11 | AI（実装タスク） | 実装変更に合わせて更新 |
| `docs/*.md`・`docs/reference/` | AI（実装タスク `/implementing-features` が集約） | 実装変更と同じ変更の中で更新する |
| テスト一覧（`docs/reference/architecture/tests-*.md`） | テストを追加・変更した人 | 該当ファイルへ1行で追記する（[アーキテクチャ](../architecture.md)） |
| 常時ロードされる4ファイル（`docs/project.md` ほか） | 同上 | 索引と要約だけ。非空行300行以内 |

出どころは `AGENTS.md` の「ドキュメント管理」と [アーキテクチャ](../architecture.md) の「ドキュメント責務」。

## 未確定事項

| 項目 | 状況 |
| ---- | ---- |
| ブランチの命名規則・ブランチの寿命 | 設定・文書に定義が無い |
| 人によるレビューの必須条件（承認者・人数） | ブランチ保護の必須承認数は 0。運用上の取り決めは文書に無い |
| コメントの書式規約 | 未定義（慣行のみ） |
| 命名規則の機械的な強制 | 専用のリントルールは未設定 |
| warn 扱いの違反を解消する期限・件数の上限 | 未定義 |
| カバレッジ目標 | `project-config.md` §6 に「80%（暫定・要調整）」。設定ファイル上の閾値（`coverage.thresholds`）は未設定で、CI では測っていない |
| バンドルサイズの閾値 | `vite.config.ts` の `chunkSizeWarningLimit: 1000`（KB）は警告のみ。ゲートとしては未定義 |
| リリース前の専用チェック・リリース判定者 | 未定義 |
| IDE の指定 | 設定・文書に定義が無い |
