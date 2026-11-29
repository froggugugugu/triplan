# 規約

* [デザインシステム](design-system.md) - 参照するデザインシステムと出典表示、src/index.css のカラートークン、予算画面の配色、表示密度、UIコンポーネントの追加手順、アクセシビリティ検査とアイコンの規約をまとめる。
* [数値入力（NumericInput）・UI規約](numeric-input-ui.md) - 数値入力コンポーネント NumericInput の props・内部ロジックと、ダークモード・コンポーネント設計・金額の桁揃え・ページ見出しなどの UI 規約をまとめる。

# 過去の問題事例

* [過去の問題事例: UI・AG Grid・スタイル](pitfalls-ui-grid.md) - AG Grid（valueSetter・列仮想化・行ID・ツリー）・ダークモードと色トークン・Radix Dialog・アクセシビリティなど、UIとスタイルで実際に踏んだ問題と対策の事例表。
* [過去の問題事例: ストア・永続化・DataAdapter](pitfalls-stores-persistence.md) - Zustandのセレクタと購読・persistの既定値変更・シードの二重発火・楽観的更新のロールバック・Zodの後方互換・appSettings追加手順など、ストア・永続化・DataAdapterで実際に踏んだ問題と対策の事例表。
* [過去の問題事例: テスト・E2E](pitfalls-testing.md) - シードデータのUUID形式・年度ずれ・Testing Libraryのクエリ・jsdomの制約・トースト検証の偽陰性など、ユニットテストとE2Eで実際に踏んだ問題と対策の事例表。
* [過去の問題事例: サーバー・DB・認証・権限・外部API](pitfalls-server-auth.md) - ON DELETE CASCADE・TRUNCATE CASCADE・timestamptzの精度・CORS・リフレッシュトークン競合・読み取り403・権限のズレなど、サーバー・DB・認証・権限・外部APIで実際に踏んだ問題と対策の事例表。
* [過去の問題事例: ツール・依存更新・ビルド](pitfalls-tooling-deps.md) - Biome・npm audit／npm ci・dependabot・メジャー更新の挙動差・サーバーtscのshared検査など、ツール・依存更新・ビルドで実際に踏んだ問題と対策の事例表。
* [過去の問題事例: ドメインロジック・設計](pitfalls-domain-design.md) - 年度月変換・EVMのPVスケール・デモデータの妥当性・shared→features依存の回避・索引構築の計算量など、ドメインロジックと設計で実際に踏んだ問題と対策の事例表。
