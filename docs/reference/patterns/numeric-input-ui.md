---
type: document
title: "数値入力（NumericInput）・UI規約"
description: "数値入力コンポーネント NumericInput の props・内部ロジックと、ダークモード・コンポーネント設計・金額の桁揃え・ページ見出しなどの UI 規約をまとめる。"
tags: [reference, patterns, ui, numeric-input, forms, dark-mode]
status: stable
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T22:58:05Z }
---

> [`docs/development-patterns.md`](../../development-patterns.md) から分割した詳細リファレンス。常時ロードされないため、必要なときにこのファイルを直接Readする。

## 6. 数値入力（NumericInput）コンポーネント

### 6.1 設計の背景

`NumericInput`（`src/shared/components/ui/numeric-input.tsx`）は `type="text"`（`inputMode="decimal"`）ベースの数値入力コンポーネント。全角数字・全角ピリオドを自動的に半角に変換し、入力中の先頭ゼロを除去する（ただし「0.5」のような小数点前の単一0は保持）。

従来の `type="number"` では、ブラウザの自動フォーマットが負値やワイルドカード入力を処理しきれず、複数の単価・金額フィールドで齟齬が生まれていた。実装のコメントは、`type="number"` を使わない理由を「ブラウザの `type="number"` は全角入力を受け付けないため」としている。

### 6.2 使用場面

テストを除く16ファイル・49箇所で使っている（`grep '<NumericInput' src`で数えた値）。

| 領域 | 使用ファイル |
| --- | --- |
| 担当者・チーム（単価履歴・契約単価など） | `MemberDialog`・`TeamMemberDialog` |
| 予算管理 | `BudgetBreakdownDialog`・`BudgetAdjustmentDialog`・`SaasContractDialog`・`OtherExpenseActualDialog`・`PersonnelPlanPanel`・`AiUsageGrid`・`AiUsageMemberAllocationPanel` |
| 案件・商流・EVM | `ProjectDialog`・`ProjectCommerceDialog`・`EvmPanel` |
| 見積・月次実績 | `EstimateRecordDialog`・`AddUnplannedActualDialog` |
| 設定 | `SystemSettingsPage`・`SetupWizardDialog` |

### 6.3 実装パターン

`NumericInput`は`value: number` / `onValueChange: (value: number) => void`を受け取る（`onChange`ではない点に注意。`type`/`value`/`onChange`は`React.ComponentProps<'input'>`からOmitされている）。それ以外のinput属性と`ref`はそのまま渡せる。

```typescript
import { NumericInput } from '@/shared/components/ui/numeric-input'

// useStateとの組み合わせ
const [amount, setAmount] = useState(0)
<NumericInput
  value={amount}
  onValueChange={setAmount}
  placeholder="万円"
/>

// React Hook Formとの組み合わせ（watch/setValueで橋渡しする。
// Controllerのfieldをそのまま{...field}展開してはいけない
// ＝ fieldのonChangeとNumericInputのonValueChangeはシグネチャが異なるため）
const amount = watch('amount')
<NumericInput
  value={amount ?? 0}
  onValueChange={(v) => setValue('amount', v)}
/>
```

**重要**: 入力中は、負値・不正値のとき`onValueChange`が呼ばれない（外部stateを汚染しない）。空文字は`0`として扱われる。フォーカスアウト時は無効値を`0`に置き換えて`onValueChange(0)`を呼ぶ。丸めや範囲チェックが必要な場合は呼び出し側（フォーム送信時のZodバリデーション等）で実施する。

### 6.4 内部ロジック

変換・パースの関数は`src/shared/utils/numeric-input-utils.ts`にある。

1. **入力中（onChange）**: `stripLeadingZeros()`で表示テキストの先頭ゼロを除去し、`parseNumericInput()`（内部で全角→半角に変換する）でパースできた場合のみ`onValueChange`を呼ぶ（無効な入力中は表示のみ更新し、外部stateは据え置く）
2. **フォーカスアウト時（onBlur）**: `toHalfWidthNumeral()`で全角→半角に変換してから`parseNumericInput()`で確定値を算出し、表示テキストを`String(確定値)`に正規化して`onValueChange`を呼ぶ（無効値は`0`にフォールバック）

---

## 7. UI 規約

### 7.1 ダークモード

```typescript
// OK: shadcn/ui のセマンティックカラー（自動対応）
className="text-foreground bg-background border-border"

// OK: Tailwind の dark: プレフィックス
className="bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-gray-100"

// NG: ハードコードされた色値（ダークモードで見えなくなる）
style={{ backgroundColor: '#f0f0f0' }}
// → AG Grid の getRowStyle 等でやむを得ない場合は CSS変数を使う
```

### 7.2 コンポーネント設計

- **Presentational**: props のみに依存、ストアを直接参照しない
- **Container**: ストア/hooks を使用、pages ディレクトリまたは feature のトップに配置
- `components/` 配下で `useXxxStore` を直接呼ぶ場合は Container であることを意識する

### 7.3 shadcn/ui コンポーネント追加

```bash
npx shadcn@latest add <component-name>
```

追加後は `src/shared/components/ui/` に配置される。`components.json` が無いためCLIが使えない場合の手順は
[デザインシステム](design-system.md) §9.4 を参照。

### 7.4 条件付きスタイル

```typescript
import { cn } from '@/lib/utils'

<div className={cn(
  'rounded-lg border p-4 transition-colors',
  isActive && 'border-primary bg-primary/5',
  isError && 'border-destructive bg-destructive/5',
)}>
```

### 7.5 通貨・数値の桁揃え表示

表形式で複数の通貨値が縦に並ぶ箇所（合計行・サマリー行等）では、値によって小数の有無が
混在すると桁が揃わず視認性が悪化する（例: ＄→万円換算(`convertUsdToManYen`)や係数計算由来の
小数値と、整数値が同一列内に混在するケース）。会計UIの定石（Excel/Google Sheetsの「会計」書式等）
に倣い、以下の3点セットで統一する。

```typescript
// OK: 万円建て金額は共通フォーマッタmanYenFormatter（固定小数点2桁）を再利用する
import { manYenFormatter as currencyFormatter } from '@/shared/utils/budget-utils'
// セルには 'text-right tabular-nums' を付与する

// NG: ファイルごとにオプション未指定のIntl.NumberFormatを個別定義
// （整数値は小数なし、小数値は最大3桁までと桁数が不揃いになる。かつ13箇所で重複していた）
const currencyFormatter = new Intl.NumberFormat('ja-JP')
```

右寄せ単体では小数点の位置は揃わない（「100」と「100.50」は末尾の文字が揃うだけで小数点が
ズレる）。ゼロパディングで全ての値の小数桁数を統一した上で右寄せし、tabular-numsで
プロポーショナルフォントの文字幅差（「1」と「8」等）による微妙なガタつきも解消する。
予算管理画面の万円建て金額表示は`src/shared/utils/budget-utils.ts`の`manYenFormatter`（共通定義）を
`import { manYenFormatter as currencyFormatter } from '@/shared/utils/budget-utils'`の形で再利用し、
ファイルごとの個別定義を増やさない。＄建て金額（AI利用費タブ）は`usdFormatter`として各ファイルに
個別定義したまま（2箇所のみのためRule of Three未達、共通化していない）。
NumericInputによる編集用セル（入力中の値）は対象外とし、既存の表示・正規化仕様に従う。
なお、オプション未指定の`new Intl.NumberFormat('ja-JP')`は予算管理画面の外に3箇所残っている
（`EvmLineChart.tsx`・`MemberSummaryGrid.tsx`・`TeamPage.tsx`）。

**右寄せの適用範囲**: 予算管理画面（`src/features/budget/`）では、金額（万円/＄）に限らず、
工数（人月）・係数・人数等、表形式で縦に並ぶ数値セル全般に`text-right`（可能なら`tabular-nums`も）
を適用する。ただし以下は対象外とする:
- 単一の標準フォーム入力欄（他行と比較・整列する文脈がない、例: SaaS契約ダイアログの単価入力）
- `flex justify-between`等のレイアウトで既に数値が右端に位置している要約パネル（例:
  BudgetBreakdownDialogの小計表示、BudgetAdjustmentDialogの履歴リスト）。これらは`text-align`を
  変更しても見た目が変わらないため対象外とする
- カード形式で横並び表示する統計値（例: BudgetActualDashboardの予算総額/実績合計カード、
  OtherExpenseActualDialogの予算額/実績合計/残額カード）。単一の大きな数値を中央表示する用途のため
  中央寄せ（`text-center`）のまま維持する

### ページ見出しと補足説明（2026-11）

- 業務画面のページ見出しは`PageHeader`（`src/shared/components/PageHeader.tsx`。props: `title`・`description`・`titleAddon`・`actions`・`className`）を使う（`<h1>`を手書きしない。設定画面（`WbsSettingsPage`・`PhaseSettingsPage`）・`/admin/*`は未移行）。説明文は**1文**まで。操作のコツ・計算の根拠・例外の扱いなど
  2文目以降は`InfoTip`（`src/shared/components/InfoTip.tsx`。情報アイコン。ホバー・フォーカス・クリックで開く。アクセシブルネームの`label`が必須）へ畳み、`titleAddon`に置く
- 「これが無いと操作できない」案内は`InfoTip`に隠さず、画面に短く書く
- ツールバーのラベル・表の数値セルは`whitespace-nowrap`で縦に潰れないようにし、入りきらない幅では`flex-wrap`で段を落とす
- 表の見出しは`break-keep`＋`<wbr />`で折り返し位置を指定する（日本語は任意の文字間で折れて「ステー／タ／ス」のようになる）

