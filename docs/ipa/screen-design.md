---
type: document
title: "画面設計書"
description: "src/App.tsx の全ルートを画面一覧表にし、画面遷移図と共通 UI（サイドバー・ワークスペースの共通バー・アカウントメニュー・ガード・ダイアログ）を実装から読み取ってまとめた文書。"
tags: [ipa, 基本設計, 画面設計, routing]
status: draft
sources:
  - resource: "リポジトリ実装（ブランチ docs/ipa-techdocs-okf・コミット 557e48d 時点）"
  - resource: "src/App.tsx"
    title: "ルーティング定義（画面一覧の正本）"
  - resource: "src/shared/data/document-template-master.ts"
    title: "アプリ同梱の IPA 準拠ドキュメントテンプレート「画面設計書」（章立ての雛形）"
  - resource: "IPA 機能要件の合意形成ガイド"
    title: "画面編"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T23:07:51Z }
---

## この文書の位置づけ

稼働中の実装からリバースエンジニアリングで起こした画面設計書である。
章立てはアプリ自身が持つ IPA 準拠テンプレート（`src/shared/data/document-template-master.ts` の「画面設計書」）に従う。

- 画面 ID（`SCR-*`）はこの文書で振った番号で、実装には存在しない。
- 個々の画面の項目・操作は書き写さず、[ルーティングの詳細](../reference/project/routing.md) と [利用ガイド](../guide/overview.md) へ渡す。
- 動作モード（local／postgres）は [システム方式設計書](system-architecture.md) を参照。

## 画面一覧

`src/App.tsx` が定義する `<Route>` は41個。内訳は、画面33、転送6、レイアウトを載せる入れ物2（`/admin/*` と `*`）。
以下の3つの表で41個すべてを覆う。

### 表の読み方

| 列 | 意味 |
| --- | --- |
| レイアウト | `Layout`（業務画面。左にサイドバー）／`AdminLayout`（管理画面。左にメニュー）／なし |
| ガード | ルート定義で画面を包んでいるコンポーネント。入れ物側の `RequireAuth` は全画面に共通なので省く |
| モード | `両方`＝local・postgres の両方で使う。`postgres`＝postgres モードでだけ意味を持つ |

ガードの動きは「共通UI仕様」の「ガード」を参照。

### レイアウトなし（2画面）

| 画面ID | 画面名 | パス | コンポーネント | レイアウト | ガード | モード |
| --- | --- | --- | --- | --- | --- | --- |
| SCR-001 | ランディングページ | `/` | `LandingPage` | なし | なし | 両方 |
| SCR-002 | ログイン | `/login` | `LoginPage` | なし | なし | postgres |

### 業務画面（`Layout` 配下。19画面＋転送5）

入れ物のルートは `path="*"`。`RequireAuth` → `Layout` の順に包む。

| 画面ID | 画面名 | パス | コンポーネント | レイアウト | ガード | モード |
| --- | --- | --- | --- | --- | --- | --- |
| SCR-101 | ダッシュボード | `/dashboard` | `DashboardPage` | Layout | なし | 両方 |
| SCR-102 | ポートフォリオ | `/portfolio` | `PortfolioPage` | Layout | なし | 両方 |
| SCR-103 | プロジェクト一覧 | `/projects` | `ProjectsPage` | Layout | なし | 両方 |
| SCR-104 | プロジェクトサマリー | `/project-summary` | `ProjectSummaryPage` | Layout | なし | 両方 |
| SCR-105 | 見積 | `/estimates` | `EstimatesPage` | Layout | `FinancialAccessGuard` | 両方 |
| SCR-106 | WBS | `/wbs` | `WbsPage` | Layout | なし | 両方 |
| SCR-107 | WBS 列設定 | `/wbs-settings/:projectId` | `WbsSettingsPage` | Layout | なし | 両方 |
| SCR-108 | スケジュール | `/schedule` | `SchedulePage` | Layout | なし | 両方 |
| SCR-109 | 工程定義 | `/schedule-settings/:projectId` | `PhaseSettingsPage` | Layout | なし | 両方 |
| SCR-110 | アサイン | `/assignment` | `AssignmentPage` | Layout | なし | 両方 |
| SCR-111 | チーム | `/team` | `TeamPage` | Layout | なし | 両方 |
| SCR-112 | 組織設計の試算 | `/org-design` | `OrgDesignPage` | Layout | なし | 両方 |
| SCR-113 | 予算管理 | `/budget` | `BudgetPage` | Layout | `FinancialAccessGuard` | 両方 |
| SCR-114 | 月次実績 | `/monthly-actuals` | `MonthlyActualsPage` | Layout | なし | 両方 |
| SCR-115 | 月次明細 | `/statements` | `StatementsPage` | Layout | `FinancialAccessGuard` | 両方 |
| SCR-116 | レポート | `/reports` | `ReportsPage` | Layout | なし（CSV 出力の欄はページ内で `useCanViewFinancials` により出し分け） | 両方 |
| SCR-117 | マイワーク（自分のアサイン） | `/my-work` | `MyWorkPage` | Layout | `RequireAuth` | postgres |
| SCR-118 | 作業記録 | `/daily-records` | `DailyRecordsPage` | Layout | `RequireAuth` | postgres |
| SCR-119 | 担当タスク | `/my-tasks` | `MyTasksPage` | Layout | `RequireAuth` | postgres |

| 転送ID | パス | 転送先 | 実装 |
| --- | --- | --- | --- |
| RDR-101 | `/members` | `/team` | `<Navigate replace>` |
| RDR-102 | `/wbs-templates` | `/admin/wbs-templates` | `<Navigate replace>` |
| RDR-103 | `/document-templates` | `/admin/document-templates` | `<Navigate replace>` |
| RDR-104 | `/tech-tags` | `/admin/tech-tags` | `<Navigate replace>` |
| RDR-105 | `/companies` | `/admin/companies` | `<Navigate replace>` |

`Layout` 配下には、どのパスにも一致しないときの受け皿（404 画面）のルートが無い。

### 管理画面（`AdminLayout` 配下。12画面＋転送1）

入れ物のルートは `path="/admin/*"`。`RequireAuth` → `AdminLayout` の順に包む。業務画面の入れ物（`*`）より前に定義されている。

| 画面ID | 画面名 | パス | コンポーネント | レイアウト | ガード | モード |
| --- | --- | --- | --- | --- | --- | --- |
| SCR-201 | 全社設定 | `/admin/settings` | `SystemSettingsPage` | AdminLayout | `AdminAccessGuard`（`settings:manage`） | 両方 |
| SCR-202 | データ管理 | `/admin/data` | `DataManagementPage` | AdminLayout | `AdminAccessGuard`（`users:manage`） | 両方 |
| SCR-203 | 所属会社 | `/admin/companies` | `CompaniesPage` | AdminLayout | なし | 両方 |
| SCR-204 | 技術タグ | `/admin/tech-tags` | `TechTagsPage` | AdminLayout | なし | 両方 |
| SCR-205 | WBS テンプレート | `/admin/wbs-templates` | `WbsTemplatesPage` | AdminLayout | なし | 両方 |
| SCR-206 | ドキュメントテンプレート | `/admin/document-templates` | `DocumentTemplatesPage` | AdminLayout | なし | 両方 |
| SCR-207 | ユーザー | `/admin/users` | `UserManagementPage` | AdminLayout | `RequireAuth requiredRole="admin"` | postgres |
| SCR-208 | SSO 設定 | `/admin/sso-settings` | `SsoSettingsPage` | AdminLayout | `RequireAuth requiredRole="admin"` | postgres |
| SCR-209 | 通知設定 | `/admin/notifications` | `NotificationSettingsPage` | AdminLayout | `RequireAuth requiredRole="admin"` | postgres |
| SCR-210 | API キー | `/admin/api-keys` | `ApiKeysPage` | AdminLayout | `RequireAuth requiredRole="admin"` | postgres |
| SCR-211 | 外部ツール接続 | `/admin/external-tools` | `ExternalToolsPage` | AdminLayout | `RequireAuth requiredRole="admin"` | postgres |
| SCR-212 | 監査証跡 | `/admin/audit-logs` | `AuditLogsPage` | AdminLayout | `RequireAuth requiredRole="admin"` | postgres |

| 転送ID | パス | 転送先 | 実装 |
| --- | --- | --- | --- |
| RDR-201 | `/admin` | `settings:manage` を持てば `/admin/settings`、持たなければ `/admin/companies` | `AdminIndexRedirect` |

SCR-207〜212 は、local モードでは `AdminLayout` のメニューに出ない（`postgresOnly`）。
一方、ルートのガード `RequireAuth` は local モードで何もしないため、ルート定義だけを見る限り URL を直接開くことは妨げられない。

### 件数の確かめ方

次のコマンドで `src/App.tsx` の `path` 属性を数える。42件が出力され、うち1件はコメント内の `path="*"` なので、`<Route>` は41個になる。

```bash
grep -o 'path="[^"]*"' src/App.tsx | wc -l
```

| 区分 | 件数 | この文書の ID |
| --- | ---: | --- |
| レイアウトなしの画面 | 2 | SCR-001〜002 |
| 業務画面 | 19 | SCR-101〜119 |
| 管理画面 | 12 | SCR-201〜212 |
| 転送 | 6 | RDR-101〜105、RDR-201 |
| 入れ物のルート | 2 | `/admin/*`、`*` |
| 合計 | 41 | |

## 画面遷移図

サイドバー・タブ・ガードによる主な遷移を示す。画面内リンクは、ページコンポーネントから読み取れた代表的なものだけを載せる。

```mermaid
flowchart TB
  Landing["SCR-001 ランディング /"]
  Login["SCR-002 ログイン /login"]
  Dash["SCR-101 ダッシュボード"]

  Landing -- "ボタン" --> Dash
  Login -- "ログイン成功" --> Dash
  Dash -. "postgres で未認証" .-> Login

  subgraph Side["サイドバー（Layout）"]
    Dash
    Port["SCR-102 ポートフォリオ"]
    MyWork["マイワーク"]
    Projects["SCR-103 プロジェクト一覧"]
    WS["ワークスペース"]
    Team["SCR-111 チーム"]
    Org["SCR-112 組織設計の試算"]
    Budget["SCR-113 予算管理"]
    Actuals["SCR-114 月次実績"]
    Stmt["SCR-115 月次明細"]
    Reports["SCR-116 レポート"]
  end

  subgraph WSTabs["ワークスペースのタブ（ProjectWorkspaceBar）"]
    Summary["SCR-104 サマリー"]
    Est["SCR-105 見積"]
    Wbs["SCR-106 WBS"]
    Sched["SCR-108 スケジュール"]
    Assign["SCR-110 アサイン"]
  end

  subgraph MyTabs["マイワークのタブ（MyWorkTabs）"]
    MW["SCR-117 アサイン"]
    DR["SCR-118 作業記録"]
    MT["SCR-119 担当タスク"]
  end

  WS --> Summary
  MyWork --> MW
  Port -- "行のリンク" --> Summary
  Projects -- "行の操作" --> Summary
  Projects --> Wbs
  Projects --> Sched
  Projects --> Assign
  Wbs <--> WbsSet["SCR-107 WBS 列設定"]
  Sched <--> PhaseSet["SCR-109 工程定義"]
  MW --> DR
  MW --> Summary
  MT --> Summary
  Reports -- "データ管理へのリンク" --> Data

  subgraph Admin["管理画面（AdminLayout）"]
    Settings["SCR-201 全社設定"]
    Data["SCR-202 データ管理"]
    Master["SCR-203〜206 マスタ"]
    AdminOnly["SCR-207〜212 管理者"]
  end

  Side -- "歯車ボタン" --> Settings
  Admin -- "システムに戻る" --> Side
```

- ワークスペースの5画面は `?projectId=<id>` を受け取り、タブを移っても選んだプロジェクトを引き継ぐ（`useProjectSelection`）。
- 作業記録は `?view=diary`・`?memberId=`・`?date=` を受け取る（`MyWorkPage` からのリンクで確認）。
- クエリパラメータの仕様は [ルーティングの詳細](../reference/project/routing.md) を参照。

## 個別画面設計

画面ごとの項目定義・操作・メッセージは、この文書へ書き写さない。次の文書を正とする。

| 画面 | 仕様（リファレンス） | 使い方（ガイド） |
| --- | --- | --- |
| 全画面の概要・クエリ・権限 | [ルーティングの詳細](../reference/project/routing.md) | [利用ガイドの全体像](../guide/overview.md) |
| SCR-001・ウィザード・デモデータ | [EVM・商流ほか](../reference/project/features-evm-commerce.md) | [はじめに](../guide/getting-started.md) |
| SCR-101〜104（ダッシュボード・ポートフォリオ・プロジェクト） | [features/ の構成 A](../reference/architecture/directory-features-a.md) | [プロジェクト管理の基礎](../guide/project-management.md) |
| SCR-105（見積） | [features/ の構成 B](../reference/architecture/directory-features-b.md) | [見積と不確実性コーン](../guide/estimation.md) |
| SCR-106〜112（WBS・スケジュール・アサイン・チーム・組織設計） | [features/ の構成 A](../reference/architecture/directory-features-a.md) | [計画を立てる](../guide/planning.md) |
| SCR-113（予算管理） | [予算のスキーマ](../reference/data-model/schemas-budget.md) | [予算と EVM](../guide/budget.md) |
| SCR-114（月次実績）・SCR-117〜119（マイワーク） | [ルーティングの詳細](../reference/project/routing.md) | [月次実績と締め](../guide/actuals.md) |
| SCR-115・116（月次明細・レポート） | [帳票設計書](report-design.md) | [商流とレポート](../guide/commerce.md) |
| SCR-201〜212（管理画面） | [認証・ガバナンス](../reference/project/features-auth-governance.md) | [権限とシステム設定](../guide/admin.md) |
| SCR-209〜211（通知・API キー・外部ツール） | [外部連携](../reference/project/features-integration.md) | [外部ツール連携](../guide/integration.md) |

## 共通UI仕様

### レイアウト

| レイアウト | 実装 | 構成 |
| --- | --- | --- |
| `Layout` | `src/shared/components/Layout.tsx` | 左にサイドバー（折りたたみ可）、右に画面本体。横断検索ダイアログを持つ |
| `AdminLayout` | `src/features/admin/components/AdminLayout.tsx` | 左にメニュー、右に内容。左上の「システムに戻る」で業務画面へ戻る |

`Layout` は画面をまたいで使う設定（予算の全社設定値、案件別の工程定義・WBS 列設定）をここで1回読み込む。

### サイドバー（`Layout` の `navSections`）

| 見出し | 項目 | 遷移先 | 表示条件 |
| --- | --- | --- | --- |
| （なし） | ダッシュボード | `/dashboard` | 常時 |
| （なし） | ポートフォリオ | `/portfolio` | 常時 |
| （なし） | マイワーク | `/my-work` | `authenticatedOnly`（postgres モード専用） |
| プロジェクト | プロジェクト一覧 | `/projects` | 常時 |
| プロジェクト | ワークスペース | `/project-summary` | 常時 |
| 組織・予算 | チーム | `/team` | 常時 |
| 組織・予算 | 組織設計の試算 | `/org-design` | 常時 |
| 組織・予算 | 予算管理 | `/budget` | `financial`（金額を見られるときだけ） |
| 月次 | 月次実績 | `/monthly-actuals` | 常時 |
| 月次 | 月次明細 | `/statements` | `financial` |
| 月次 | レポート | `/reports` | 常時 |

- 上部に横断検索の入口がある。`Cmd+K`／`Ctrl+K` でも開閉する（`GlobalSearchDialog`）。
- 「ワークスペース」はワークスペースの5画面と2つの設定画面（`/wbs-settings/`・`/schedule-settings/`）にいる間、現在地として強調される。「マイワーク」は3画面にいる間、同様に強調される。
- 折りたたみ時は見出しの代わりに区切り線を出し、項目名は `title` 属性で示す。
- 下部には、テーマ切替（ライト／ダークほか）、ガイドツアーのボタン（`TourMenuButton`）、アカウントメニュー、管理画面への歯車ボタン（`/admin/settings` へ遷移）が並ぶ。

### ワークスペースの共通バー（`ProjectWorkspaceBar`）

ワークスペースの5画面の最上部に置く。左でプロジェクトを選び、右のタブで画面を切り替える。

| タブ | 遷移先 | 表示条件 |
| --- | --- | --- |
| サマリー | `/project-summary` | 常時 |
| 見積 | `/estimates` | `financial` |
| WBS | `/wbs` | 常時 |
| スケジュール | `/schedule` | 常時 |
| アサイン | `/assignment` | 常時 |

- プロジェクトの選択肢は「コード - 名前（確度）」の形で出る。
- タブのリンクには現在のプロジェクトのクエリを付けるので、移動しても選び直しが要らない。

### マイワークのタブ（`MyWorkTabs`）

| タブ | 遷移先 |
| --- | --- |
| アサイン | `/my-work` |
| 作業記録 | `/daily-records` |
| 担当タスク | `/my-tasks` |

### 管理画面のメニュー（`AdminLayout` の `NAV_GROUPS`）

| グループ | 項目 | 表示条件 |
| --- | --- | --- |
| 設定 | 全社設定 | `settings:manage` |
| 設定 | データ管理 | `users:manage` |
| マスタ | 所属会社・技術タグ・WBS テンプレート・ドキュメントテンプレート | 常時 |
| 管理者 | ユーザー・SSO 設定・通知設定・API キー・外部ツール接続・監査証跡 | postgres モードのみ（`postgresOnly`） |

local モードでは権限の判定をせず、すべて許可として扱う。権限で全項目が消えたグループは見出しごと出さない。

### アカウントメニュー

postgres モードでログインしているときだけ、サイドバー下部に人型のアイコンボタン（`aria-label="アカウント"`）が出る。
押すとポップオーバーが開き、氏名・メールアドレス・ロールと「ログアウト」を表示する。
ログアウト後は `/login` へ明示的に遷移する。local モードにはログアウトの概念が無いので、ボタン自体を出さない。

### ガード

| ガード | 実装 | 条件を満たさないとき |
| --- | --- | --- |
| `RequireAuth` | `src/features/auth/components/RequireAuth.tsx` | postgres モードで未認証なら `/login` へ転送。`requiredRole`／`requiredPermission` を満たさなければ `/dashboard` へ転送。セッション復元中は「読み込み中...」を出す。local モードでは何もしない |
| `FinancialAccessGuard` | `src/shared/components/FinancialAccessGuard.tsx` | 転送せず、「金額情報は非表示に設定されています」の案内カードに差し替える |
| `AdminAccessGuard` | `src/features/admin/components/AdminAccessGuard.tsx` | 転送せず、「この機能を利用する権限がありません」のカードに差し替える。local モードでは常に許可 |

- 金額を見られるかの判定は `useCanViewFinancials`。postgres モードは `financials:read` 権限、local モードは表示トグル（`app-store.showFinancials`）。
- 画面側のガードは誤操作を防ぐためのもので、認可の実体はサーバー側にある（[認証・ガバナンス](../reference/project/features-auth-governance.md)）。

### ダイアログ・通知・読み込み

| 要素 | 規約・実装 |
| --- | --- |
| ダイアログ | shadcn/ui（Radix UI）の `Dialog`。フォームを持つ `DialogContent` には `max-h-[90vh] overflow-y-auto` を付ける（[UI 規約](../reference/patterns/numeric-input-ui.md)） |
| トースト | `Toaster` を `App` の直下に1つ置く。保存の失敗や CSV 出力の完了を知らせる |
| ガイドツアー | `TourProvider` を `App` の直下に1つ置く（React Joyride） |
| 読み込み中 | ルートの遅延ロード中は `Suspense` のフォールバック「読み込み中...」を全画面に出す |
| 配色・ダークモード・アクセシビリティ | [デザインシステム](../reference/patterns/design-system.md) |

## 未確定事項

- 画面 ID の正式な採番規則（この文書の `SCR-*`・`RDR-*` は仮の番号）。
- どのパスにも一致しない URL を開いたときに見せる画面（404 相当のルートが定義されていない）。
- local モードで SCR-207〜212（管理者向けの画面）や SCR-117〜119（マイワーク）の URL を直接開いたときの画面表示（ルートのガードは素通しになる。各ページ内の挙動はこの文書では確かめていない）。
- 対応ブラウザと画面サイズの下限（E2E が Chromium で動くことは分かるが、サポート対象の定義は実装に無い）。
- 各画面のメッセージ一覧（エラー文言は各コンポーネントに分散しており、一覧としては管理されていない）。
- 画面遷移図に載せていない画面内リンク（ダッシュボードのアラートからの遷移など）の網羅。
