---
type: document
title: "工程別ドキュメントの対応表（IPA 準拠33種）"
description: "IPA の公開資料に基づく工程別ドキュメント33種のうち、どれを実装から起こしたか、どれを起こしていないかとその理由の一覧。"
tags: [ipa, index, document-map]
status: draft
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱の IPA 準拠ドキュメントテンプレート（33種）"
  - resource: "https://www.ipa.go.jp/"
    title: "IPA 共通フレーム2013（SLCP-JCF2013）・非機能要求グレード2018・機能要件の合意形成ガイド・ユーザのための要件定義ガイド 第2版"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T22:58:05Z }
---

## この文書の位置づけ

このフォルダの文書は、**すでに動いている実装から逆向きに起こした**ものです。
開発の前に書かれた設計書ではありません。次の方針で作っています。

- **実装が正**: コード・設定ファイル・マイグレーションを読んで確かめた事実だけを書く
- **作らない**: 実装から読み取れない事項（目標値・体制・業務上の合意）は数値や方針を作らず、
  各文書の末尾の「未確定事項」に挙げる。自組織で使うときに埋める欄になる
- **書き写さない**: 詳細は [詳細リファレンス](../reference/index.md) に既にあるので、リンクで渡す
- **章立て**: アプリ自身が持つ IPA 準拠テンプレート（管理画面の「ドキュメントテンプレート」33種）の
  章立てを骨格に使う

## 対応表

「区分」の意味は次のとおりです。

| 区分 | 意味 |
| ---- | ---- |
| 作成 | 実装から起こした文書がこのフォルダにある |
| 既存 | 同じ役割の文書が別のフォルダにあるので、そちらを正とする |
| 対象外 | 実装から逆向きには起こせない（ある時点の記録や、発注側との合意の文書） |

| # | 工程 | ドキュメント | 区分 | 文書 / 理由 |
| -: | ---- | ------------ | ---- | ----------- |
| 1 | 要求整理 | 要求一覧（システム化の方向性） | 対象外 | 開発前の要求の記録。実装からは経緯を復元できない。背景は [コンセプト](../guide/concept.md) を参照 |
| 2 | 要求整理 | RFP（提案依頼書） | 対象外 | 発注側が調達のために書く文書。本ツールは調達で作られていない |
| 3 | 要件定義 | 業務要件定義書 | 作成 | [business-requirements.md](business-requirements.md) |
| 4 | 要件定義 | 機能要件定義書 | 作成 | [functional-requirements.md](functional-requirements.md) |
| 5 | 要件定義 | 非機能要件定義書 | 作成 | [non-functional-requirements.md](non-functional-requirements.md) |
| 6 | 基本設計 | システム方式設計書 | 作成 | [system-architecture.md](system-architecture.md) |
| 7 | 基本設計 | 画面設計書 | 作成 | [screen-design.md](screen-design.md) |
| 8 | 基本設計 | 帳票設計書 | 作成 | [report-design.md](report-design.md) |
| 9 | 基本設計 | バッチ設計書 | 作成 | [batch-design.md](batch-design.md) |
| 10 | 基本設計 | データベース設計書 | 作成 | [database-design.md](database-design.md) |
| 11 | 基本設計 | 外部インタフェース設計書 | 作成 | [external-interface-design.md](external-interface-design.md) |
| 12 | 基本設計 | 結合テスト計画書 | 作成 | [integration-test-plan.md](integration-test-plan.md) |
| 13 | 詳細設計 | 詳細設計書 | 作成 | [detailed-design.md](detailed-design.md)（索引型。細目は詳細リファレンス） |
| 14 | 詳細設計 | 開発方針書（コーディング規約） | 作成 | [development-policy.md](development-policy.md) |
| 15 | 詳細設計 | 単体テスト計画書 | 作成 | [unit-test-plan.md](unit-test-plan.md) |
| 16 | 単体テスト | 単体テスト仕様書（テストケース） | 既存 | テストコードが仕様。一覧は [ストア](../reference/architecture/tests-stores.md)・[フィーチャー](../reference/architecture/tests-features.md)・[共有レイヤー](../reference/architecture/tests-shared.md) |
| 17 | テスト共通 | テスト実施方針書（共通） | 作成 | [test-policy.md](test-policy.md) |
| 18 | 単体テスト | 単体テスト報告書 | 対象外 | ある時点の実施記録。結果は CI の実行ログが正 |
| 19 | 結合テスト | 結合テスト仕様書 | 既存 | テストコードが仕様。一覧は [インフラ・サーバー](../reference/architecture/tests-infra-server.md) |
| 20 | 結合テスト | 結合テスト報告書 | 対象外 | ある時点の実施記録。結果は CI の実行ログが正 |
| 21 | システムテスト | システムテスト計画書 | 作成 | [system-test-plan.md](system-test-plan.md)（仕様は [E2E の一覧](../reference/architecture/tests-e2e.md)） |
| 22 | セキュリティ試験 | セキュリティテスト計画書 | 作成 | [security-test-plan.md](security-test-plan.md) |
| 23 | セキュリティ試験 | セキュリティ試験報告書 | 対象外 | ある時点の実施記録。第三者診断は未実施 |
| 24 | 負荷試験 | 性能・負荷テスト計画書 | 作成 | [performance-test-plan.md](performance-test-plan.md) |
| 25 | 負荷試験 | 性能・負荷テスト報告書 | 対象外 | 負荷試験は未実施 |
| 26 | 受け入れテスト | 受入テスト計画書 | 対象外 | 利用部門が受け入れの基準を決めて書く文書。導入先ごとに作る |
| 27 | 受け入れテスト | 受入テスト報告書・検収確認書 | 対象外 | 同上 |
| 28 | 移行 | データ移行計画書 | 作成 | [data-migration-plan.md](data-migration-plan.md) |
| 29 | 移行 | 業務移行計画書（マニュアル整備含む） | 既存 | 利用者向けの手引きは [利用ガイド](../guide/index.md)。教育・切替の計画は導入先ごとに作る |
| 30 | 移行 | 移行リハーサル・移行結果報告書 | 対象外 | ある時点の実施記録 |
| 31 | 運用設計 | 運用設計書 | 作成 | [operation-design.md](operation-design.md) |
| 32 | リリース判定 | リリース判定チェックリスト | 作成 | [release-checklist.md](release-checklist.md) |
| 33 | リリース判定 | プロジェクト完了報告書 | 対象外 | プロジェクトの締めの記録。実装からは起こせない |

## 自組織で使うときに埋めるもの

- 各文書の末尾の「未確定事項」
- 区分が「対象外」の文書のうち、導入に要るもの（受入テスト計画・業務移行計画など）。
  雛形は管理画面の「ドキュメントテンプレート」（`/admin/document-templates`）から取り出せる

## 保守の方針

- 実装を変えたら、該当する文書を同じ変更の中で直す（文書だけを後から直さない）
- 文書を足したら `npm run docs:index` で一覧と TechDocs のナビを作り直し、
  `npm run docs:check` で書式とリンクを検査する
