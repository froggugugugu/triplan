# Changelog

このファイルは [release-please](https://github.com/googleapis/release-please) が Conventional Commits から自動更新します。

## [0.2.0](https://github.com/froggugugugu/triplan/compare/v0.1.0...v0.2.0) (2026-12-03)


### Features

* プロジェクトのワークスペース化と共通見出し・情報アイコンでUI/UXの骨格を整理 ([780edd0](https://github.com/froggugugugu/triplan/commit/780edd0ad56430978c5e91f6f9d4884b81185c66))
* マイワーク（自分のアサイン俯瞰・担当タスクのタブ）を追加 ([d806b2c](https://github.com/froggugugugu/triplan/commit/d806b2c1397fb1ddea95260a2ef2c8cb8184f9c7))
* 作業記録に日記ビュー（月のまとめと日々の読み下し）を追加し、月次実績・自分のアサインから行き来できるようにする ([d73748e](https://github.com/froggugugugu/triplan/commit/d73748ea991dfec11a4c55632e11e45c84484d7c))
* 作業記録の日・週の表示でも、時間軸の上にその月の集計を常に出す ([#50](https://github.com/froggugugugu/triplan/issues/50)) ([9cef8b9](https://github.com/froggugugugu/triplan/commit/9cef8b9c85fc634d2389b9505dd867b67f33983f))
* 作業記録の画面（時間軸で予定と実績を記録）をマイワークに追加 ([9aa716d](https://github.com/froggugugugu/triplan/commit/9aa716dffe588dbfc5771d1acf1417dbf26c07cf))
* 担当者の希望の登録UIと組織設計の試算での充足表示を追加 ([c471c4b](https://github.com/froggugugugu/triplan/commit/c471c4b48ed65156bc085444566693b3efa391a7))
* 日次で集計される月を既存画面で読取専用にし、計画外稼働のアラートと締め前の確認を追加 ([1efef79](https://github.com/froggugugugu/triplan/commit/1efef79af73b6342ceefa0ce0bfbbb6e4c5a3a83))
* 日次の作業記録で同じ担当者の枠の重なりを禁止する判定と、空き時間へ収める計算を追加 ([befd803](https://github.com/froggugugugu/triplan/commit/befd803dc74f987ac9dea8e32eb55fc850dd31bd))
* 日次の作業記録のDBスキーマと、同じ担当者の枠の重なりを禁じる排他制約を追加 ([735fea1](https://github.com/froggugugugu/triplan/commit/735fea14d4690f3947f71e279eb845eb2f5926fb))
* 日次の作業記録のクライアント通信口とストアを追加 ([16c1d37](https://github.com/froggugugugu/triplan/commit/16c1d37c12450acef9805d5325dcf26b7c723064))
* 日次の作業記録のサーバーAPIと月次実績への再集計を追加 ([d923295](https://github.com/froggugugugu/triplan/commit/d92329545f58644c94440480a0acd6e9705b3b3f))
* 日次の作業記録の基盤（型・権限・人月換算の共通化・案件色トークン）を追加 ([511db1a](https://github.com/froggugugugu/triplan/commit/511db1a6c2f1bd7744ff09bfb514d7f7a3878fd4))
* 日次の作業記録の集計・按分の純関数と時間軸ビュー用の配置・リンク化を追加 ([8c7e02d](https://github.com/froggugugugu/triplan/commit/8c7e02dc60367e3b11b65f65ed7b1aea15967ba3))
* 日次の作業記録を日付の変わり目・計画変更・月次締め・設定変更で月次実績へ反映 ([819dfa3](https://github.com/froggugugugu/triplan/commit/819dfa344367c9ebab24a54ad5b2bc15eae44df4))
* 組織設計の案と担当者の希望の永続化（ストア・API・DB）を追加 ([16abc7c](https://github.com/froggugugugu/triplan/commit/16abc7ce92d3e3dd528b7d14e907a89726c1c106))
* 組織設計の試算の型・権限・計算ロジックを追加 ([ff9195f](https://github.com/froggugugugu/triplan/commit/ff9195ff8fa082b5020e6bbbb1c09da568dc1528))
* 組織設計の試算画面（/org-design）を追加 ([0119fa8](https://github.com/froggugugugu/triplan/commit/0119fa84300162f23371266af9f4017df7068a00))
* 組織階層の呼称（部門・課）を全社設定で変更できるようにする ([95fb44b](https://github.com/froggugugugu/triplan/commit/95fb44b18d94b998b11b906334ee33ebd7ac84cb))
* 計画外作業タスクを進捗・起票・公開APIから除外し、エクスポートとアラートに日次の作業記録を反映 ([83ab132](https://github.com/froggugugugu/triplan/commit/83ab1327c4da766e419d095f0e7bae114900dec6))


### Bug Fixes

* DBに接続を切られたときにAPIサーバーが落ちないようにする ([a1580a2](https://github.com/froggugugugu/triplan/commit/a1580a2ba185653662c707682c560e462c08c9a2))
* high脆弱性のある依存を更新（zod 4移行を含む） ([#38](https://github.com/froggugugugu/triplan/issues/38)) ([1a0938e](https://github.com/froggugugugu/triplan/commit/1a0938ecea353dbcadab53bd4374c5a96595e123))
* 作業記録で読み込み済みの期間と表示が一致するときだけ枠を出し、未分類の案内を表示中の期間と明記する ([557e48d](https://github.com/froggugugugu/triplan/commit/557e48d7c7583a9e435a069083a66644e0edc7ec))
* 日次の作業記録でメモの本文が応答やエラーから漏れる経路を塞ぎ、再集計を堅牢にする ([d74cb24](https://github.com/froggugugugu/triplan/commit/d74cb2404b5f480ce0172e3ee69af59e1070e130))
* 計画外稼働アラートで小さい人月に粗い換算時間を添えない ([b145770](https://github.com/froggugugugu/triplan/commit/b145770b8561828e4db2e607a46353649618d9b6))


### Performance

* 作業記録を期間で探す問い合わせに開始日の下限を付ける ([21d9d42](https://github.com/froggugugugu/triplan/commit/21d9d428b20aefcf37cd6b95e41635d3cd3b1b2e))

## 0.1.0 (2026-09-08)

### Features

- 初回公開リリース。人・モノ・金の3軸でプロジェクトを一体管理するリソース配分・意思決定支援ツール
