---
type: document
title: "リリース判定チェックリスト"
description: "このリポジトリで機械判定できるリリース条件（コマンドつき）と、人が判断する条件を分けたチェックリスト。"
tags: [ipa, リリース判定, release, checklist]
status: draft
sources:
  - resource: "リポジトリ実装（ブランチ docs/ipa-techdocs-okf・コミット 557e48d 時点）: .github/workflows/・.husky/・package.json・server/package.json・vite.config.ts・playwright*.config.ts・e2e/a11y.spec.ts・release-please-config.json"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱の IPA 準拠テンプレート「リリース判定チェックリスト」（章立ての雛形）"
  - resource: "IPA 共通フレーム2013（SLCP-JCF2013）"
    title: "IPA 共通フレーム2013（SLCP-JCF2013）"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:07:43Z }
---

## テスト完了基準

既に動いている実装からリバースエンジニアリングで起こしたチェックリスト。**機械判定できる項目**と
**人が判断する項目**を分ける。状態欄はリリースのたびに記入する。

### 機械判定できる項目

コマンドはリポジトリのルートで実行する。「CI」欄はそのコマンドを走らせる GitHub Actions のワークフロー。

| # | 項目 | コマンド | 合格条件 | CI | 状態 |
| --- | --- | --- | --- | --- | --- |
| 1 | lint・フォーマット（クライアント。書き込みなし） | `./node_modules/.bin/biome ci .` | 終了コード0 | `ci.yml`（client） | ☐ |
| 2 | 単体・コンポーネントテスト（クライアント） | `npm run test:run` | 全件成功 | `ci.yml`（client） | ☐ |
| 3 | 依存方向（クライアント） | `npm run depcruise` | 違反0件 | `ci.yml`（client） | ☐ |
| 4 | 型チェック＋本番ビルド（クライアント） | `npm run build` | 終了コード0 | `ci.yml`（client） | ☐ |
| 5 | 型チェック（サーバー） | `npm --prefix server run build` | 終了コード0 | `ci.yml`（server） | ☐ |
| 6 | 依存方向（サーバー） | `npm --prefix server run depcruise` | 違反0件 | `ci.yml`（server） | ☐ |
| 7 | 単体・結合テスト（サーバー。Testcontainers、Docker 必須） | `npm --prefix server run test:run` | 全件成功 | `ci.yml`（server） | ☐ |
| 8 | E2E（local モード・Chromium） | `npm run e2e` | 全件成功 | `e2e.yml` | ☐ |
| 9 | アクセシビリティ（WCAG 2.1 A／AA。#8 に含まれる） | `npx playwright test e2e/a11y.spec.ts` | 違反0件 | `e2e.yml` | ☐ |
| 10 | 依存の脆弱性（クライアント） | `npm audit --audit-level=high` | high 以上0件 | `security-audit.yml` | ☐ |
| 11 | 依存の脆弱性（サーバー） | `npm --prefix server audit --audit-level=high` | high 以上0件 | `security-audit.yml` | ☐ |
| 12 | 静的解析 | —（ローカルのコマンドなし） | ワークフローが成功 | `codeql.yml` | ☐ |
| 13 | lockfile と一致するインストール | `npm ci`／`npm --prefix server ci` | 終了コード0 | 各ワークフロー | ☐ |

### 機械で実行できるが CI に入っていない項目

リリース前に手で実行する。

| # | 項目 | コマンド | 合格条件 | 備考 | 状態 |
| --- | --- | --- | --- | --- | --- |
| 14 | E2E（postgres モード・ロール別の到達と越権の拒否を含む） | `npm run e2e:postgres` | 全件成功 | Docker 必須。`e2e.yml` の冒頭コメントのとおり CI では実行していない | ☐ |
| 15 | チャンクサイズの退行 | `npm run build` の出力 | 1000KB 超の警告が出ない | 警告のみでビルドは失敗しない。目視 | ☐ |
| 16 | カバレッジの計測 | `npm run test:coverage` | 目標は `project-config.md` §6 に「80%（暫定・要調整）」。`vite.config.ts` にしきい値の設定は無く、未達でも失敗しない | 出力先 `testreport/coverage` | ☐ |
| 17 | 本番イメージがビルドできる | `docker compose --env-file deploy/prod.env -f docker-compose.prod.yml build` | 終了コード0 | イメージのビルドを検査する CI は無い（`docker-publish.yml` はリリース公開後に動く） | ☐ |
| 18 | 本番構成で起動し、ヘルスチェックが通る | `curl http://localhost:<WEB_PORT>/api/health` | `status: ok` | DB 接続までは確かめないエンドポイント | ☐ |
| 19 | 移行 CLI の事前検証（移行を伴うリリースのみ） | `npm --prefix server run db:migrate-from-json -- --file=<パス> --dry-run` | 検証成功・件数が想定どおり | [データ移行計画書](data-migration-plan.md) | ☐ |

### ローカルのフック（参考）

| フック | 実行内容 | 根拠 |
| --- | --- | --- |
| pre-commit | `npx lint-staged`（対象ファイルに `biome check --write`） | `.husky/pre-commit`・`package.json` |
| pre-push | `npm run check && npx tsc -b --noEmit && npm run test:run && npm run depcruise`（クライアント側のみ。サーバーのテストは含まない） | `.husky/pre-push` |

### 人が判断する項目（テスト）

| # | 項目 | 判断材料 | 状態 |
| --- | --- | --- | --- |
| T1 | 上の #1〜#13 が、リリース対象のコミットで全て成功している | GitHub Actions の実行結果。**どのチェックをマージの必須条件にしているか（ブランチ保護）はリポジトリのファイルからは確認できない** | ☐ |
| T2 | 未解決の不具合の扱い（重大度別の許容件数） | **基準は未定義** | ☐ |
| T3 | CodeQL のアラートの確認 | GitHub の Security → Code scanning | ☐ |
| T4 | 受容済みの脆弱性の再確認 | `SECURITY.md`「既知の受容済みリスク」 | ☐ |
| T5 | セキュリティ試験の未実施の観点をどう扱うか | [セキュリティテスト計画書](security-test-plan.md) | ☐ |
| T6 | 性能・負荷の確認 | 目標値・負荷テストとも未定義／未整備（[性能・負荷テスト計画書](performance-test-plan.md)） | ☐ |
| T7 | 受入テスト（利用者による確認） | **計画・記録はリポジトリに無い** | ☐ |

## ドキュメント整備

| # | 項目 | 確認方法 | 種別 | 状態 |
| --- | --- | --- | --- | --- |
| D1 | CHANGELOG と版番号 | release-please のリリース PR（`CHANGELOG.md`・`package.json`・`server/package.json` の版を更新） | 機械生成＋人が確認 | ☐ |
| D2 | コミットが Conventional Commits に従っている | リリース PR の内容が意図どおりか | 人 | ☐ |
| D3 | 常時ロードされる4文書（`docs/project.md` ほか）が実装と一致し、各300行以内 | 目視（超過は `session-start` フックが警告） | 人 | ☐ |
| D4 | 利用者向けガイド（`docs/guide/`）が変更に追従している | [セルフホスト手順](../guide/self-host.md)・[管理者ガイド](../guide/admin.md) ほか | 人 | ☐ |
| D5 | 公開 API の仕様書が実装と一致 | `server/openapi/v1.yaml` | 人 | ☐ |
| D6 | テストを追加・変更したら一覧へ追記済み | [テスト一覧（E2E）](../reference/architecture/tests-e2e.md) ほか | 人 | ☐ |
| D7 | 新しい画面・ダイアログを a11y 検査の対象へ追加済み | `e2e/a11y.spec.ts` の対象リスト | 人 | ☐ |

## 移行準備

| # | 項目 | 確認方法 | 種別 | 状態 |
| --- | --- | --- | --- | --- |
| M1 | 新しいマイグレーションが生成・コミットされている | `server/drizzle/migrations/` と `server/src/db/schema.ts` の差が無い（`npm --prefix server run db:generate` で新しいファイルが出ない） | 機械で確認できる（CI には無い） | ☐ |
| M2 | マイグレーションが本番相当のデータに適用できる | 本番のダンプを戻した検証用 DB で `npm --prefix server run db:migrate` | 人（リハーサル） | ☐ |
| M3 | 適用前のバックアップ | `pg_dump`（[セルフホスト手順](../guide/self-host.md)） | 人 | ☐ |
| M4 | 切り戻し手順の確認 | ダウンマイグレーションは無い。ダンプからの復元と前の版での起動を確かめる（[データ移行計画書](data-migration-plan.md)） | 人 | ☐ |
| M5 | データ移行（local → postgres）のリハーサル（該当時のみ） | 回数・合格条件は**未定義** | 人 | ☐ |
| M6 | 新フィールドが `optional` で追加され、既存データの読み込みを壊さない | レビュー（[データモデル](../data-model.md)） | 人 | ☐ |

## 運用準備

| # | 項目 | 確認方法 | 種別 | 状態 |
| --- | --- | --- | --- | --- |
| O1 | 追加・変更された環境変数が `deploy/env.example`・`server/env.example`・[運用設計書](operation-design.md) に反映されている | `server/src/env.ts` と突き合わせる | 人 | ☐ |
| O2 | 本番の `deploy/prod.env` に必須の値が入っている | `server` が起動時に検証する（不足・不正は起動しない） | 機械（起動時） | ☐ |
| O3 | 管理者アカウントが存在し、ログインできる | 画面で確認 | 人 | ☐ |
| O4 | バックアップの取得と復元を試している | **頻度・訓練の方針は未定義** | 人 | ☐ |
| O5 | 監視・通報の準備 | **監視方式は未定義**（実装にあるのは `/api/health` と compose の DB ヘルスチェック） | 人 | ☐ |
| O6 | 利用者・ロールの棚卸し | 管理画面 `/admin/users` | 人 | ☐ |
| O7 | 月次締めの途中でリリースしない等の業務日程の調整 | **基準は未定義** | 人 | ☐ |

## リリース判定

| 項目 | 内容 |
| --- | --- |
| リリースの作り方 | `main` へのマージ → release-please がリリース PR を作成 → その PR のマージでタグと GitHub Release → `docker-publish.yml` が `triplan-web`・`triplan-server` を ghcr.io へ公開 |
| 判定の時点 | リリース PR をマージする前 |
| 判定条件 | 機械判定 #1〜#13 が成功、手動実行 #14〜#18 が成功、人が判断する項目に未解決が無いこと（**組織としての判定基準は未定義**。本表は実装から導いた最小の案） |
| 判定者・承認経路 | **未定義** |
| 判定結果の記録先 | **未定義** |

| 判定 | 日付 | 判定者 | 条件付きの場合の条件 |
| --- | --- | --- | --- |
| ☐ 可 ／ ☐ 条件付き可 ／ ☐ 否 | | | |

## リリース後の監視計画

| # | 項目 | 確認方法 | 状態 |
| --- | --- | --- | --- |
| P1 | `docker-publish.yml` が成功し、イメージが公開された | GitHub Actions の実行結果 | ☐ |
| P2 | 本番を更新し、3コンテナが起動している | `docker compose ... ps`（[セルフホスト手順](../guide/self-host.md)） | ☐ |
| P3 | マイグレーションが適用された | `docker compose ... logs server` に「マイグレーションが完了しました」 | ☐ |
| P4 | ヘルスチェックとログイン | `/api/health`、画面でのログイン | ☐ |
| P5 | エラーログの確認 | `docker compose ... logs server` | ☐ |
| P6 | 監視する期間・指標・切り戻しの判断基準 | **未定義** | ☐ |

## 未確定事項

- リリースの判定者・承認経路・記録先、判定会議の要否。
- マージの必須チェック（ブランチ保護）の設定内容。ワークフローの定義は確認したが、必須かどうかは GitHub 側の設定でありファイルからは読み取れない。
- 未解決の不具合の許容基準、カバレッジ目標の確定値（現在は「80%（暫定・要調整）」で、機械的なしきい値は無い）。
- postgres モードの E2E（#14）と本番イメージのビルド（#17）を CI に入れるかどうか。
- 性能・負荷、DAST・ペネトレーションテスト、受入テストをリリース条件に含めるかどうか。
- 移行のリハーサルの回数と合格条件、リリース後の監視期間と切り戻しの判断基準。
- 本書のコマンドは定義（`package.json`・ワークフロー）を確認したもので、この文書の作成時に全件を実行して結果を確かめてはいない。#11 の `npm --prefix server audit` は、CI では `working-directory: server` での `npm audit` として書かれている。
