---
type: document
title: "過去の問題事例: テスト・E2E"
description: "シードデータのUUID形式・年度ずれ・Testing Libraryのクエリ・jsdomの制約・トースト検証の偽陰性など、ユニットテストとE2Eで実際に踏んだ問題と対策の事例表。"
tags: [reference, patterns, pitfalls, testing, e2e, playwright, vitest]
status: stable
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T22:58:05Z }
---

> [`docs/development-patterns.md`](../../development-patterns.md) から分割した詳細リファレンス。常時ロードされないため、必要なときにこのファイルを直接Readする。

新しい事例は表の末尾へ追記する（問題｜原因｜対策）。分野が合わなければ他の`pitfalls-*.md`へ。

## 事例一覧

| 問題 | 原因 | 対策 |
| ---- | ---- | ---- |
| DOM 要素の重複選択（E2E） | AG Grid の pinned/body 重複行 | コンテナ指定セレクタ使用 |
| タイムゾーンでテスト失敗 | `new Date('YYYY-MM-DD')` が UTC 解釈 | `new Date(year, month, day)` を使用 |
| E2E テスト誤マッチ | `getByText()` の部分一致で類似文言を誤検出（例: 「予算内訳」vs「先に予算内訳を登録してください」） | `exact: true` オプション使用 or `.first()` で最初のマッチを指定 |
| E2E シードデータの静かな読み込み失敗 | あらゆるエンティティの `id`/`projectId`/`divisionId`等（`Project`/`Member`/`Section`/`EffortEntry`等ほぼ全スキーマの`id`が`z.guid()`）に16進数以外の文字（例: `se01`の`s`、`me01`の`m`、`e1`のような短縮id）を含めると`DatabaseSchema.parse()`が失敗し、`jsonStorage.load()`が例外を握りつぶして空データベースにフォールバックする（`部門が登録されていません`・`案件がありません`等の空状態表示になり、他フィールドは正しく見えるため原因が分かりにくい） | E2Eシードデータの id は必ず `0-9a-f` のみで構成する完全なUUID形式にする（例: `00000000-0000-4000-8000-00000000ec01`）。`'e1'`等の短縮idは使わない。空状態が予期せず表示されたら、まずシードデータ全エンティティのUUID形式を疑う |
| コンポーネントテストの構造依存クエリ破損 | UIをカード分割から単一テーブルに再構成する等、DOM構造を変えるリファクタで `.closest('div.rounded-lg')` のような実装詳細に依存したテストクエリが軒並み壊れる（例: PersonnelPlanPanelの4カード→単一表への再構成） | テストは可能な限り`role`/`label`/表示テキストを起点にクエリし、DOM階層に依存するクエリ（`.closest()`等）を使う場合は再構成時に必ず見直す前提でコメントを残す |
| E2E: シードした`fiscalYear`と表示中の年度がずれる | `BudgetPage.tsx`の`selectedFiscalYear`初期値はシードデータの`Database.fiscalYear`ではなく、実行時の現在日時から`getCurrentFiscalYear()`で算出される。年度をまたぐタイミングでシードデータに固定年度（例: `'2025-04'`）を仮定したアサイン等を仕込むと、実行日によって対象年度がずれて集計が0になる | 年度依存のシードデータ（`AssignmentEntry.monthlyValues`のキー等）は、テスト内で現在日時から動的に年度を算出するヘルパー（`getCurrentFiscalYearAprilKey()`等）を使って生成する。ハードコードされた年度文字列をアサイン等の月次データに使わない |
| Testing Libraryの`getByText()`がJSX補間で分割されたテキストを見つけられない | `進捗 {progress}%`のようなJSX式は`進捗 `/`67`/`%`の複数テキストノードに分割されてDOMに描画されるため、`screen.getByText('進捗 67%')`が「text broken up by multiple elements」で失敗する（`MemberSkillPanel`のロードマップ進捗表示で発生） | 完全一致の文字列マッチではなく、カスタム関数マッチャーで要素の結合済みテキストを比較する: `screen.getByText((_, el) => el?.textContent === '進捗 67%')` |
| モック化したZustandストアを使うコンポーネントテストで、アクション呼び出し後にUIが更新されない | `vi.fn().mockImplementation(...)`でストアをモックすると実際のZustand購読・再レンダー機構が働かないため、モックのクロージャ変数（例: `skillEvaluations`配列）をアクション内で書き換えても呼び出し元コンポーネントは自動再レンダーされない。加えて`setState('')`のような「変更後も同じ値」への更新はReactが`Object.is`で同一と判定してバイパスするため、狙った再レンダーが起きないケースもある（`MemberSkillPanel.test.tsx`で発覚） | モックストアを使うテストでアクション呼び出し後にUIの変化を検証したい場合は、`render()`が返す`rerender`を保持しておき、アクション実行後に明示的に`rerender(<Component .../>)`を呼んでから再アサーションする。本番コードでは実際のZustandの購読機構が自動で処理するため、この対応はテストコード限定の回避策であることをコメントで明記する |
| Radix `Tabs`で非アクティブタブの中身がテストから見つからない | `Tabs.Content`は既定でアクティブでないタブの中身をDOMからアンマウントする（`forceMount`未指定時）。`TeamMemberDialog`を「スキル・成長記録」タブに切り替えず`getByRole('cell', ...)`等で中身を探すと要素が見つからず失敗する。また`Tabs.Trigger`はネイティブ`<button>`だが`role="tab"`を明示しているため、Testing Libraryの`getByRole('button', { name: ... })`ではヒットしない | タブ内のコンテンツを検証する前に必ず`getByRole('tab', { name: ... })`でトリガーをクリックしてからアクティブ化する。Playwright側も同様に`dialog.getByRole('tab', { name: ... }).click()`でタブを開いてから内部要素を操作する（`Collapsible`のトリガー開閉と同じ「先に開く」パターンだが、role名が`button`ではなく`tab`である点に注意） |
| jsdom環境ではRechartsの`ResponsiveContainer`が子要素を描画しない | `ResizeObserver`やレイアウト計算に依存する`ResponsiveContainer`はjsdom（DOM APIのスタブ実装、実レイアウトなし）では幅・高さを取得できず、内部の`LineChart`/`Legend`等を一切レンダリングしない。`EvmPanel.test.tsx`で`screen.getByText('PV（計画）')`等のLegend文言を検証しようとすると要素が見つからず失敗する | コンポーネントテストではチャート内部のSVG要素・Legend文言を検証せず、`.recharts-responsive-container`コンテナ自体の存在確認に留める。実際の描画・色の視認性確認はPlaywright E2Eで行う（本プロジェクトに`Chart`系コンポーネントの単体テストが元々存在しないのはこのため） |
| ユニットテストが`new Date()`（テスト実行時点の現在日時）に暗黙依存し、実行日によって失敗する | `svar-gantt-utils.test.ts`の`calculateDateRange`テストは`const now = new Date()`を基準にデフォルト表示範囲を計算しており、テスト作成時点の日付を前提に期待値（月）をハードコードしていた。作成時と異なる日にテストを実行すると`expect(result.start.getMonth()).toBe(9)`のようなアサーションが失われた前提とズレて失敗する（`e2e/dashboard.spec.ts`のシード`fiscalYear`ズレと同根の問題だが、ユニットテスト側でも起こりうる） | 「現在日時」を暗黙の入力として使うロジックをテストする場合、`new Date()`をテスト内でモック（`vi.setSystemTime()`等）して固定するか、関数側に基準日を引数として注入できるようにし、テストからは固定値を渡す。テスト実行日に依存する期待値をハードコードしない |
| AG Grid以外でも`role="combobox"`を持つ要素が複数存在するとE2Eで検索に失敗する | native `<select>`要素やRadix Popoverトリガー等、AG Grid以外でも`role="combobox"`を持つ要素が複数存在しうる。E2Eで`page.getByRole('combobox')`を使うとstrict modeエラーが発生し、特定要素が選択できない | E2Eで`getByRole('combobox')`を使う際は、セレクタを`button[role="combobox"]`等で種別ごとに絞り込むこと。または`.first()`で最初のマッチを明示的に指定する |
| Radix Popover + cmdk系UIのE2Eで、通常の`click()`/`fill()`が「element was detached」のリトライ地獄でハングする | 月次実績のダイアログ（Combobox3連続選択）のE2Eで、①itemのclickは選択成功と同時にPopoverごとunmountされるためPlaywrightのactionabilityチェックがdetachとみなして永遠にリトライ、②開閉時にPopover内容が再マウントされ検索inputへのfillも同様にハング、③マウント直後の複数ストア非同期ロード（4連続set）によるグリッド再レンダーと操作が衝突、の3種のflakeが並列実行の高負荷時に頻発した | ①選択肢は`dispatchEvent('click')`（actionabilityチェックなし・即発火）で選び、成否は**トリガーの表示テキスト**で別途検証する。dispatch自体も短timeoutを付けてtry-catchでリトライへ回す（発火後のunmountは無害）。②操作と結果確認を`expect(async () => {...}).toPass()`で丸ごとリトライする（再解決で新要素を掴み直す）。③シード後に初期ロードの静定を待ってから操作を始める（`monthly-actuals.spec.ts`の`seedAndNavigate`参照）。「detached」でハングしたら要素の消滅がバグではなく**成功の副作用**でないかをまず疑う |
| Playwrightの`webServer`が`reuseExistingServer`のとき、同一ポートで動いている**別プロジェクトの**devサーバーへ接続してテストする | E2E実行時にポート5173を別プロジェクト（yado-search）のViteが使用していたところ、Playwrightは「URLが応答する＝サーバー起動済み」とみなして自分のViteを起動せず、全テストが**無関係のアプリ**に対して実行されてタイムアウトした。エラーメッセージは「heading not found」で、原因（別アプリに接続している）が読み取れない | `playwright.config.ts`の`webServer.command`に`--strictPort`を付け、ポートを`E2E_PORT`環境変数で切り替え可能にする（`E2E_PORT=5273 npx playwright test`）。strictPortにより指定ポートが使用中ならViteの起動自体が失敗し、別アプリへ接続する前に気づける。E2Eが「要素が見つからない」で一斉にタイムアウトしたら、まずerror-context.mdのページスナップショットで**どのアプリが表示されているか**を確認する |
| 「エラートーストが出ないこと」を素朴に検証すると偽陰性になる（修正前でも通ってしまう） | ①shadcn/uiのToastはRadixの`ToastViewport`=`<ol>`／`Toast`=`<li>`として描画され、**`role="status"`は付かない**ため`getByRole`系で取れない ②**トーストは約5秒で自動的に消える**（`TOAST_REMOVE_DELAY=1000000`は状態配列からの削除遅延であって表示時間ではない）。そのため「一定時間待ってから存在しないことを確認する」形にすると、待つほど見逃す。で実際にこの偽陰性を踏み、製品修正を無効化しても通るテストを一度書いてしまった | `page.addInitScript`＋MutationObserverで**トーストの出現を記録**し、後から記録を検証する（`e2e-postgres/personas.ts`の`installToastRecorder`/`expectNoErrorToast`）。addInitScriptはナビゲーションのたびに実行されるため画面遷移をまたいでも記録が続く。**「〜が起きないこと」のテストは、製品側の修正を一時的に無効化して失敗することを確認してから採用する**（成立しない検証は無いより悪い） |
| jsdomは`Blob`/`File`の`text()`を実装していないため、ファイル読み込みを伴うUIの単体テストが「何も起きない」形で落ちる | マスタCSV取込のコンポーネントテストで、`userEvent.upload`しても読み込み後の表示が出なかった。製品コードは`await file.text()`（ブラウザ標準）で、既存の実績CSV取込も同じ書き方。**jsdom側の欠落**で、既存はE2Eしか無かったため表面化していなかった | 製品コードを`FileReader`へ書き換えるのではなく、`src/test/setup.ts`で`Blob.prototype.text`を`FileReader`ベースに補う。ブラウザで動く書き方を歪めない。「アップロードしても画面が変わらない」でテストが落ちたら、まず環境側のAPI欠落を疑う（`typeof file.text`を1行で確認できる） |
