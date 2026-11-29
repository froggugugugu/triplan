# ディレクトリ構成

* [ディレクトリ構成: src/features/（projects〜budget）](directory-features-a.md) - src/features/ のうち projects・members・actuals・assignment・schedule・team・companies・budget の各ディレクトリにあるコンポーネント・ページ・ユーティリティの役割を一覧する。
* [ディレクトリ構成: src/features/（tech-tags〜admin）](directory-features-b.md) - src/features/ のうち tech-tags・dashboard・guide-tour・daily-records・my-tasks・org-design・estimates・document-templates・statements・reports・landing・auth・admin の各ディレクトリにあるコンポーネント・ページ・ユーティリティの役割を一覧する。
* [ディレクトリ構成: src/shared/・infrastructure/・stores/・lib/](directory-shared.md) - src/shared/（components・data・hooks・types・utils）と src/infrastructure/・src/stores/・src/lib/・src/test/ にあるファイルの役割を一覧する。
* [API サーバー（server/）のディレクトリ構成](server.md) - server/（Fastify + Drizzle ORM のAPIサーバー）のディレクトリ構成と各ファイルの役割、ルートごとに必要な権限を一覧する。

# テスト一覧

* [テスト一覧: ストア](tests-stores.md) - src/stores/__tests__/ にあるZustandストアのテストファイルごとに、検証対象と反証ケースを一覧にする。
* [テスト一覧: フィーチャー](tests-features.md) - src/features/ 配下（utils・components・pages・api）のテストファイルごとに、配置先・検証対象・反証ケースを一覧にする。
* [テスト一覧: 共有レイヤー](tests-shared.md) - src/shared/（types・utils・hooks・components・data）のテストに加え、DataAdapterの契約テスト・一部のストアテスト・CSSトークンのテストについて、配置先・検証対象・反証ケースを一覧にする。
* [テスト一覧: インフラ・サーバー](tests-infra-server.md) - src/infrastructure/（ストレージ・フォームバリデーション・アダプタ切替）と server/（認証・監査・外部ツール・通知・日次記録・統合テスト）のテストファイルごとに、配置先・検証対象・反証ケースを一覧にする。
* [テスト一覧: E2E（e2e/・e2e-postgres/）](tests-e2e.md) - e2e/（localモード）と e2e-postgres/（postgresモード）のPlaywrightテストファイルごとに、検証するユーザーフローと反証ケースを一覧にする。
