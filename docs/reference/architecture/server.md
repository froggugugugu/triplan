---
type: document
title: "API サーバー（server/）のディレクトリ構成"
description: "server/（Fastify + Drizzle ORM のAPIサーバー）のディレクトリ構成と各ファイルの役割、ルートごとに必要な権限を一覧する。"
tags: [reference, architecture, directory-structure, server, api, authorization]
status: stable
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T22:58:05Z }
---

> [`docs/architecture.md`](../../architecture.md) から分割した詳細リファレンス。常時ロードされないため、必要なときにこのファイルを直接Readする。

Fastify + Drizzle ORM + PostgreSQL による独立したAPIサーバー。クライアント側の `PostgresApiAdapter` が呼び出す。

```
server/
├── src/
│   ├── index.ts           # エントリーポイント
│   ├── app.ts             # buildApp() ファクトリ（Fastifyインスタンス構築。CORS・圧縮・cookie・認証プラグインと全ルートを登録）
│   ├── env.ts             # 環境変数のzod検証（envSchema。検証に失敗したら`process.exit(1)`）
│   │
│   ├── db/
│   │   ├── schema.ts      # Drizzle pgTable定義（53テーブル。業務エンティティのほか、users・refreshTokens・ssoProviderConfigs・
│   │   │                    apiKeys・auditLogs・notificationChannels・notificationLogs・externalToolConnections・appSettings・
│   │   │                    dailyRecords・dailyRecordManagedMonths・dailyRecordReconcileState を含む）
│   │   ├── client.ts      # Drizzle DB クライアント初期化。`Tx`（トランザクション内の実行子）と
│   │   │                    `Executor`（dbとtxのどちらでも渡せる型）を公開
│   │   ├── closed-months.ts # getClosedMonths(executor)=締め済み月の導出。ルート（assignments・projects）と
│   │   │                    日次の作業記録の再集計が共用するためdb配下に置く（ルート同士の循環回避）
│   │   ├── export-database.ts  # `GET /api/database/export`（admin限定）。日次の作業記録は**メモを含めず**に出す
│   │   │                         （列を選んで読む。書き出す前に日付の変わり目まで追いつく）
│   │   ├── import-database.ts  # `POST /api/database/import`（admin限定）。作業記録はメモ無しで投入し、
│   │   │                         「日次が所有する担当者×月」を枠から作り直す（実績の値はエクスポートのまま＝
│   │   │                         締め済み月を変えない）。反映済みの日付は消し、次の読込で追いつかせる
│   │   └── migrate.ts     # DB マイグレーション実行スクリプト
│   │
│   ├── routes/
│   │   ├── resolve-author-name.ts # 投稿者名のサーバースタンプ（req.user→usersの表示名、無ければemail）と
│   │   │                         timestamp列向けのISO文字列→Date変換（体制メモ・見積の共通化）
│   │   ├── crud-factory.ts     # 汎用CRUD ルートファクトリ（registerCrudRoutes()。
│   │   │                         beforeList（一覧の読込前フック）と、afterCreate/afterUpdate/afterDeleteへの
│   │   │                         操作者（req.user）の受け渡しを持つ。排他制約違反（23P01）は409へ写す。
│   │   │                         filterRows(rows, user)で一覧の行レベル閲覧制御（ユーザー不明は空配列＝フェイルクローズ）。
│   │   │                         で**楽観ロック**（X-Expected-Updated-Atヘッダーを
│   │   │                         UPDATEのWHEREへ畳み込み、食い違えば412。未送出は従来動作・
│   │   │                         不正値は400）を追加。POST/PATCH/DELETE/batchをトランザクション化し、
│   │   │                         業務操作と同一トランザクションで監査証跡（auditLogs）へ追記する。
│   │   │                         PATCHは差分抽出のため更新前rowを常にSELECTする（従来は
│   │   │                         afterUpdateフック設定時のみ）。P1-bで
│   │   │                         beforeCreateへ第2引数req.user（actorスタンプ用・後方互換）と
│   │   │                         beforeDeleteフック（CrudValidationErrorで400拒否）、
│   │   │                         afterUpdateへ第2引数context（更新前row・patch。status遷移の
│   │   │                         検知＝CR承認通知用）を追加）
│   │   ├── auth.ts             # 認証ルート（POST /api/auth/login・/api/auth/refresh・/api/auth/logout、GET /api/auth/me＝要ログイン）
│   │   ├── users.ts            # ユーザー管理ルート（admin限定）
│   │   ├── app-settings.ts     # appSettings専用ルート（P0-b。GET=金額系はpartnerへ非返却/PATCH=settings:manage・フィールド単位パッチ。
│   │   │                         hoursPerDay・workdaysPerMonthが変わったら、日次管理の締め前の月を換算し直す）
│   │   ├── health.ts           # ヘルスチェック
│   │   ├── webhooks.ts         # 外部完了同期のWebhook受信（Phase 2）。
│   │   │                         POST /api/webhooks/tasks/:source。URLシークレット認証・
│   │   │                         source別アダプタ（generic/backlog/jira/asana/github）・
│   │   │                         CSV経路と同一セマンティクスの3段突合・冪等・
│   │   │                         突合不能202＋skipログ。Asanaはハンドシェイク＋APIフェッチ。
│   │   │                         GitHubはX-GitHub-Eventヘッダでissues判定＋closed/reopened、
│   │   │                         外部ID=owner/repo#番号、pingは202受理
│   │   ├── audit-logs.ts       # 監査証跡の参照・保持管理（users:manage限定）。
│   │   │                         GET /api/auditLogs（entity/entityId/action絞り込み・
│   │   │                         既定100件/最大500件・新しい順・usersとLEFT JOINして
│   │   │                         actorNameを解決）／GET /api/auditLogs/entities／
│   │   │                         GET /api/auditLogs/stats（総件数・最古の記録日時）／
│   │   │                         DELETE /api/auditLogs?days=（保持期間パージ。daysは365・180・90のいずれか）。
│   │   │                         **追記・更新の経路を持たず、削除も期間指定のみ**
│   │   │                         （id指定の個別削除は提供しない＝恣意的な抹消の防止。
│   │   │                         それ以外のdaysは400。パージ自体も同一トランザクションで監査ログへ記録）
│   │   ├── api-keys.ts         # APIキー管理（公開API v1、users:manage限定）。発行時のみ
│   │   │                         平文を返しSHA-256ハッシュのみ保存・有効/無効・削除
│   │   ├── external-tools.ts   # 外部ツール接続管理（API起票基盤 Phase 2）。
│   │   │                         **一覧GETのみ`data:write`**（起票実行と同権限。で
│   │   │                         `users:manage`から緩和＝editorが起票先を選べず起票できなかった
│   │   │                         実バグの修正。トークンは元々返さないので秘密は増えない）。
│   │   │                         作成/更新/削除/接続テスト/metadataは`users:manage`限定のまま。
│   │   │                         CRUD＋接続テスト（/test）＋起票先の選択肢取得（/metadata）。
│   │   │                         APIトークンはAES-256-GCM暗号化保存の書き込み専用・3値PATCH。
│   │   │                         baseUrlはhttps必須＋ホスト許可リストで検証（SSRF面の限定）
│   │   ├── task-creation.ts    # WBSタスクのAPI起票実行（Phase 3、data:write）。
│   │   │                         POST /api/taskCreation/execute。サーバー側で対象を再検証
│   │   │                         （buildTaskCreationPlan＝クライアントのドライランと同一関数）・
│   │   │                         逐次POST＋約1件/秒スロットル・50件上限・1件成功ごとに外部ID即時UPDATE・
│   │   │                         taskSyncLogs（channel='api'）へ追記
│   │   ├── v1.ts               # 公開API v1（read-only）。集計を返す前に日次の作業記録の日付の変わり目まで追いつく
│   │   │                         （プラグイン内のpreHandler。仕様書の配信は除く）。タスク件数は進捗率と同じ数え方
│   │   │                         （計画外作業タスクを数えない）。APIキー認証（X-Api-Key）で
│   │   │                         billing/project-finance/statements(partner-payment・client)/alerts/
│   │   │                         projects一覧・詳細（タスク・スケジュール・進捗率、金額なし）/
│   │   │                         projects/{id}/evm（PV/EV/AC週次系列、EvmPanelと同一算出）の
│   │   │                         集計8本＋OAS配信（GET /api/v1/openapi.yaml、認証不要）。集計は
│   │   │                         shared純関数を再利用（画面・CSVと数値の単一実装）
│   │   ├── notifications.ts    # 通知チャンネル管理API（Phase 3、users:manage限定）。
│   │   │                         チャンネルCRUD（シークレットはAES-256-GCM暗号化保存・GETは
│   │   │                         設定済みフラグのみ・3値PATCH）・テスト送信・ダイジェスト手動送信・
│   │   │                         送信ログ取得
│   │   ├── sso-providers.ts    # SSOプロバイダ設定ルート（GET /api/sso-providers・PUT /api/sso-providers/:provider。admin限定）
│   │   ├── database.ts         # database export/import（GET /api/database/export・POST /api/database/import。admin限定）
│   │   └── entities/           # 業務エンティティ別ルート
│   │       ├── projects.ts     # projects（コード一意性のbeforeCreate/beforeUpdate検証=新たな重複のみ400。
│   │       │                     計画外作業タスクは、計画外の実績が置かれている間の削除と、子の追加を400）, efforts,
│   │       │                     taskSyncLogs（追記専用=readOnly）
│   │       ├── members.ts      # members
│   │       ├── org-design.ts   # orgDesignDrafts（data:read/write）, memberPreferences（書き込み=people:sensitive-read＋data:write、
│   │       │                     一覧はfilterRowsで権限保持者=全件・他=本人分のみ。filterPreferencesForViewerを単体テスト）
│   │       ├── organization.ts # divisions, sections, companies
│   │       ├── actuals.ts      # monthlyActualsConfirmations（month unique・再確定PATCH）,
│   │       │                     actualsImportLogs（追記専用=readOnly、P1-a）,
│   │       │                     monthlyCloseEvents（追記専用＋governance:approve、actorNameを
│   │       │                     req.userからサーバー側スタンプ、P1-b。**closeの前に日次の作業記録の未反映分を
│   │       │                     月次実績へ入れ、reopenの後に凍結中の変更を反映する**）
│   │       ├── assignments.ts  # assignments（1.0人月上限バリデーション。対象は計画monthlyValuesのみ、
│   │       │                     実績actualMonthlyValuesは検証対象外＝事実の記録。P1-b: 締め済み月の
│   │       │                     値が変わる書込みをbeforeCreate/beforeUpdateの差分判定で400、
│   │       │                     締め月に値を持つ行の削除をbeforeDeleteで400。
│   │       │                     **日次管理の担当者×月の実績（actualMonthlyValues）が変わる書込みは400**
│   │       │                     （値が同じキーは通す。計画は制限しない）。計画の作成・更新・削除の後に
│   │       │                     その担当者の日次管理の月を按分し直し、一覧の前に日付の変わり目まで追いつく）
│   │       ├── daily-records.ts # 日次の作業記録の専用ルート（CRUDファクトリ不使用）。GET（担当者×期間・最大62日）/
│   │       │                     POST / PATCH（楽観ロック412）/ DELETE / managed-months / unclassified-summary。
│   │       │                     **書けるのは本人（users.member_id一致。全ロール）か`daily-records:proxy`保持者**。
│   │       │                     担当者ロック→検証→締めガード（400）→メモ規則（403）→重なり（409）→書込み→
│   │       │                     担当者×月の再集計→監査（メモは伏せ字）を**1トランザクション**で行い、
│   │       │                     応答に再集計の差分（assignments・projects・managedMonths）を載せる
│   │       ├── assignment-notes.ts # assignmentNotes（体制メモ。通常のCRUD）, assignmentSnapshots（readOnlyにせず削除を開けておく）。
│   │       │                     どちらも投稿者名をreq.userからサーバー側でスタンプする
│   │       ├── risks.ts        # riskEntries（リスク登録簿。金額を持たないためreadGuardなし）
│   │       ├── csv-mapping.ts  # csvMappingProfiles（汎用CSVマッピングプロファイル。readGuardなし）
│   │       ├── schedule.ts     # scheduleEntries, dependencies, scheduleSettingsEntries
│   │       ├── tech-tags.ts    # techTags, categories, subCategories
│   │       ├── budget.ts       # divisionBudgets, budgetBreakdowns, budgetAdjustments,
│   │       │                     aiUsageEntries, aiUsageMemberAllocations, aiUsageProviders,
│   │       │                     saasContracts（+ monthlyActuals/actualRecords専用サブルート）
│   │       ├── personnel-plan.ts  # personnelPlans
│   │       ├── skills.ts       # skillEvaluations, skillRoadmapGoals（追記専用）
│   │       ├── project-progress.ts # projectProgressEntries（EVM用週次進捗率）
│   │       ├── project-baselines.ts # projectBaselines（EVMのPVの基準線。financials:read必須。クライアントは作成と参照のみ行うが、
│   │       │                     readOnly指定は無くPATCH/DELETEのルートも生成される）
│   │       ├── estimate-snapshots.ts # estimateSnapshots（見積スナップショット）。financials:read必須・
│   │       │                     投稿者名スタンプ・createdAtのDate変換・**beforeDeleteで最新版以外の削除を400で拒否**
│   │       │                     （クライアントのrevokeLatestEstimateと同じ制約の多層防御）。readOnlyにしない（DELETEを塞ぐため）
│   │       ├── commerce.ts     # changeRequests, billingMilestones（商流系。承認時のProject反映・
│   │       │                     ステータス遷移制約はクライアント側ストアが担う）
│   │       ├── wbs-templates.ts    # wbsTemplates, wbsColumnSettingsEntries
│   │       └── document-templates.ts # documentTemplates
│   │
│   ├── external-tools/    # 外部ツールAPI起票（API起票基盤）
│   │   ├── config.ts      # 接続設定のコア（純関数）: validateConnectionInput（https必須＋
│   │   │                    ホスト許可リスト＋Jiraのメール必須）・parseTargetConfig
│   │   │                    （ツール別discriminated union）・buildAuthHeaders（Backlogは
│   │   │                    ヘッダ方式＝URLへトークンを載せない）・buildApiUrl
│   │   ├── client.ts      # 外部APIへのfetch（10秒timeout・例外を投げず結果へ畳む）。
│   │   │                    encodeBodyで送信形式を出し分ける（**Backlogのみform-urlencoded**、
│   │   │                    配列は同一キー反復）。testConnection（軽量GET）・fetchToolMetadata
│   │   │                    （起票先の選択肢。Backlogはprojectid既知なら課題種別も、Jiraは
│   │   │                    サブタスク種別を除いた課題タイプも返す）
│   │   ├── payload.ts     # 起票リクエスト構築（純関数）: buildCreatePayload（ツール別・
│   │   │                    件名は[コード] タスク名でCSV経路と同形式・Jiraラベルの空白正規化・
│   │   │                    encodingを返す）・グループ解決系（buildGroupListRequest／
│   │   │                    buildGroupCreateRequest／extractGroupId／extractCreatedGroupId／
│   │   │                    buildAddToSectionRequest＝Asanaのみ起票後にセクションへ移す）・
│   │   │                    extractExternalId（**Webhookアダプタと同一形式**の外部IDを抽出、
│   │   │                    読めなければnull=誤学習しない）。対象抽出は
│   │   │                    shared/utils/task-creation-core.tsをリエクスポート
│   │   └── __tests__/     # config.test.ts, payload.test.ts
│   │
│   ├── daily-records/     # 日次の作業記録（postgres専用）のサーバー部品
│   │   ├── clock.ts       # 基準日 getAsOf()（業務タイムゾーン`APP_TIME_ZONE`の今日。計上日がこれより前の枠が実績）。
│   │   │                    `clock.now`はテストで差し替える（Date全体は偽装しない＝トークン期限を巻き込まない）
│   │   ├── note-visibility.ts # メモの列秘匿（純関数）: canReadNote（本人 or そのメモを書いた利用者）・
│   │   │                    canWriteNote（代理入力者は空か自作のメモだけ）・toViewerRecord（読めなければnoteキー自体を
│   │   │                    落とす＝空のメモと区別させない）・監査用の伏せ字（`[非表示]`）
│   │   ├── unplanned-task.ts # ensureUnplannedRow=計画外作業の受け皿。子のある案件は「計画外作業」タスク
│   │   │                    （systemKind、案件ごとに1つ＝部分unique＋ON CONFLICT DO NOTHING→読み直し）、
│   │   │                    子の無い案件は案件そのもの（taskId=案件id）に計画値なしの行を作る
│   │   ├── reconcile.ts   # reconcileMemberMonth=担当者×月の再集計（冪等）。所有（daily_record_managed_months）の
│   │   │                    upsert/削除・按分値の書込み（jsonbの `||` と `-` で行内アトミック）・空になった計画外行の削除・
│   │   │                    監査への追記・差分の返却。締め済み月は何もしない。lockMember=**担当者単位**の
│   │   │                    advisory lock（月をまたぐ枠のロック順と計画外行の二重作成を構造的に無くす）
│   │   ├── reconcile-triggers.ts # 書込み以外の再集計の契機。reconcileOwnedMonthsOfMember（計画変更の後）・
│   │   │                    reconcileMonthForAllMembers（月次締めの直前・解除の直後）・reconcileAllOwned
│   │   │                    （換算の設定変更・夜間の収束）。担当者×月ごとに別トランザクション
│   │   ├── scheduler.ts   # 日付の変わり目の反映。catchUpReconcile=`reconciled_as_of`を基準日まで進める
│   │   │                    （新しく実績になった枠の担当者×月＋所有している月すべて。advisory lockで同時に1つ）・
│   │   │                    ensureReconciledUpTo=読込前の追いつき（今日の分を確かめた後はDBに触れない・
│   │   │                    プロセス内single-flight）・startDailyRecordScheduler（60秒ごと。index.tsだけが起動）
│   │   └── __tests__/     # note-visibility.test.ts, scheduler.test.ts
│   │
│   ├── audit/             # 汎用監査証跡
│   │   ├── diff.ts        # 差分抽出（純関数）: diffChangedFields=更新前rowとpatchから
│   │   │                    「実際に値が変わったフィールド」だけを{before,after}で返す。
│   │   │                    updatedAtは常に変わるため除外し、変更0件はnull（＝ログを作らない）。
│   │   │                    null/undefinedとDate/ISO文字列を同一視して偽の差分を作らない
│   │   ├── record.ts      # recordAudit=auditLogsへの追記（**業務操作と同一トランザクション**で
│   │   │                    呼ぶ。fire-and-forgetにすると記録漏れで証跡にならない）＋
│   │   │                    entityNameFromPath（ルートpath→エンティティ名）
│   │   └── __tests__/     # diff.test.ts
│   ├── notifications/     # チャットツール通知（Phase 3）
│   │   ├── message.ts     # 6プロバイダのペイロード純関数（Slack/Teams AdaptiveCard/Google Chat/
│   │   │                    Discord 2000字切り詰め/Chatwork form-encoded/generic）＋プロバイダ別
│   │   │                    成功ステータス（200/202/204混在）の明示
│   │   ├── sender.ts      # 送信コア（復号→10秒タイムアウト→429/5xxのみ1回リトライ・
│   │   │                    Retry-After尊重60秒cap。例外を投げない）
│   │   ├── dispatch.ts    # 複数チャンネル独立配信＋notificationLogs記録（全体をtry-catchで握り
│   │   │                    業務フックを守る）
│   │   ├── events.ts      # 即時イベント（月次締め/解除・CR承認/却下）の文面構築と
│   │   │                    fire-and-forget送出。金額は文面に含めない（決定事項7）
│   │   ├── digest.ts      # 日次ダイジェスト（計画外稼働のアラートも含む。判定の前に日付の変わり目まで追いつく。
│   │   │                    alert-utilsのサーバー再利用で5種を集約・
│   │   │                    minSeverity絞り込み・同日再送防止・20行丸め）
│   │   └── __tests__/     # message.test.ts, sender.test.ts, events.test.ts, digest.test.ts
│   │
│   ├── auth/
│   │   ├── plugin.ts      # fastify.authenticateデコレータ
│   │   ├── jwt.ts         # JWT 発行・検証
│   │   ├── password.ts    # Argon2 ハッシュ・検証
│   │   ├── rbac.ts        # ロール（admin・manager・editor・viewer・partner）と権限（Permission 8種）の対応表ROLE_PERMISSIONS・
│   │   │                    hasPermission・requirePermission（preHandler。指定した権限をすべて要求）・
│   │   │                    requireEditorOrAbove（=data:write）・requireAdmin（=users:manage）・ROLE_HIERARCHY
│   │   ├── viewer-member.ts # getViewerMemberId=利用者に紐づく担当者（users.member_id）を毎回DBから読む
│   │   │                    （トークンは担当者idを持たない）。担当者の希望の閲覧範囲と日次の作業記録の本人判定が共用
│   │   ├── api-key.ts     # 公開API v1のAPIキー認証。rpk_形式生成・SHA-256ハッシュ・
│   │   │                    requireApiKey preHandler（lastUsedAtはfire-and-forget更新）
│   │   ├── crypto.ts      # SSO clientSecret 暗号化（AES-256-GCM）
│   │   └── __tests__/     # jwt.test.ts, password.test.ts, rbac.test.ts, crypto.test.ts, api-key.test.ts
│   │
│   ├── scripts/
│   │   ├── verify-external-tool.ts # 外部ツール接続の実アカウント検証CLI。
│   │   │                             DB・サーバー起動なしで本番と同じclient/payloadを通し、
│   │   │                             接続テスト→起票先の選択肢取得→実起票（EXT_CREATE=1時のみ）。
│   │   │                             env.tsのzod検証を通すためダミー値を埋めてから動的import。
│   │   │                             トークンは伏字表示。手順はdocs/guide/external-tools-setup.md
│   │   ├── create-admin.ts         # admin ユーザー作成
│   │   └── migrate-to-postgres.ts  # localStorage→PostgreSQL 移行CLI
│   │
│   └── __tests__/
│       └── integration/
│           ├── full-stack.integration.test.ts  # Testcontainers（postgres:16）での統合テスト
│           └── daily-records.integration.test.ts # 日次の作業記録（制約・再集計・専用ルート）の統合テスト
│
├── openapi/
│   └── v1.yaml            # 公開API v1のOpenAPI 3.0.3仕様書（正本。GET /api/v1/openapi.yamlで配信）
│
├── drizzle/
│   └── migrations/        # Drizzle Kitが生成したマイグレーションSQL（0000〜0033の34本）と meta/（スナップショット・_journal.json）
│
├── tsconfig.json
├── package.json           # npm scripts: dev, build, start, test, test:run, depcruise, db:generate, db:migrate,
│                            db:studio, db:seed-admin, db:migrate-from-json, verify:external-tool
├── vitest.config.ts       # Vitest設定（対象は`src/**/*.test.ts`。`@/`のaliasを明示）
├── .dependency-cruiser.cjs # 依存方向ルール（`../src/shared/types`・`../src/shared/utils`以外のsrc/配下への依存を禁止・循環依存禁止）
├── env.example            # 環境変数の記入例
├── README.md
└── drizzle.config.ts      # Drizzle Kit 設定
```

## ルートごとの認可

`server/src/auth/rbac.ts` の `ROLE_PERMISSIONS` と、各ルートの `preHandler` を読んで照合した結果。

### ロールと権限

| ロール | 権限 |
| ------ | ---- |
| `admin` | `users:manage`・`settings:manage`・`governance:approve`・`data:write`・`financials:read`・`data:read`・`people:sensitive-read`・`daily-records:proxy` |
| `manager` | `settings:manage`・`governance:approve`・`data:write`・`financials:read`・`data:read`・`people:sensitive-read`・`daily-records:proxy` |
| `editor` | `data:write`・`financials:read`・`data:read` |
| `viewer` | `financials:read`・`data:read` |
| `partner` | `data:read` |

本文中の「admin限定」は `requireAdmin()`（=`users:manage`）を指す。

### 汎用CRUD（`registerCrudRoutes`）の既定

- GET（一覧）: ログインのみ（`fastify.authenticate`）。`readGuard` を渡したエンティティはその権限も要る
- POST・PATCH・DELETE・batch PATCH: ログイン＋`writeGuard`（既定は `requireEditorOrAbove()`=`data:write`）
- `readOnly: true` のエンティティは GET と POST だけを登録する

| エンティティ（`/api/<名前>`） | 読み取り | 書き込み | 備考 |
| ----------------------------- | -------- | -------- | ---- |
| divisionBudgets・budgetBreakdowns・aiUsageProviders・aiUsageEntries・aiUsageMemberAllocations・saasContracts | `financials:read` | `data:write` | budgetBreakdowns・saasContracts等の専用サブルート（PUT/POST/PATCH/DELETE）もログイン＋`data:write` |
| budgetAdjustments | `financials:read` | `data:write` | readOnly（GET/POSTのみ） |
| personnelPlans・projectBaselines・estimateSnapshots・changeRequests・billingMilestones | `financials:read` | `data:write` | |
| monthlyCloseEvents | ログインのみ | `governance:approve` | readOnly（GET/POSTのみ） |
| memberPreferences | ログインのみ（`filterRows`で`people:sensitive-read`保持者=全件、他=本人分のみ） | `people:sensitive-read` と `data:write` の両方 | |
| actualsImportLogs・taskSyncLogs・skillEvaluations・skillRoadmapGoals | ログインのみ | `data:write` | readOnly（GET/POSTのみ） |
| projects・members | ログインのみ（`financials:read`の無いロールには金額系の値を伏せて返す） | `data:write` | |
| 上記以外（divisions・sections・companies・techTags系・efforts・assignments・assignmentNotes・assignmentSnapshots・scheduleEntries・dependencies・scheduleSettingsEntries・wbsTemplates・wbsColumnSettingsEntries・documentTemplates・projectProgressEntries・riskEntries・orgDesignDrafts・monthlyActualsConfirmations・csvMappingProfiles） | ログインのみ | `data:write` | |

### 専用ルート

| ルート | 必要な権限 |
| ------ | ---------- |
| `GET /api/health` | なし |
| `POST /api/auth/login`・`/refresh`・`/logout` | なし（`GET /api/auth/me` はログイン） |
| `/api/users`（GET・POST・PATCH） | `users:manage` |
| `/api/sso-providers`（GET・PUT） | `users:manage` |
| `/api/database/export`・`/api/database/import` | `users:manage` |
| `/api/apiKeys`（GET・POST・PATCH・DELETE） | `users:manage` |
| `/api/auditLogs`（GET・`/entities`・`/stats`・DELETE） | `users:manage` |
| `/api/notificationChannels`（CRUD・`/:id/test`）・`POST /api/notifications/digest/send`・`GET /api/notificationLogs` | `users:manage` |
| `GET /api/externalToolConnections` | `data:write` |
| `/api/externalToolConnections`（POST・PATCH・DELETE・`/:id/test`・`/:id/metadata`） | `users:manage` |
| `POST /api/taskCreation/execute` | `data:write` |
| `GET /api/appSettings` | ログインのみ（`financials:read`の無いロールには estimatedUnitPrice・defaultCoefficient・projectCoefficients・exchangeRateHistory を返さない） |
| `PATCH /api/appSettings` | `settings:manage` |
| `/api/dailyRecords`（GET・POST・PATCH `/:id`・DELETE `/:id`・`/managed-months`・`/unclassified-summary`） | ログインのみ。preHandlerに権限ガードは無く、本人か`daily-records:proxy`保持者かをハンドラ内で判定する |
| `POST /api/webhooks/tasks/:source` | JWTではなくURLシークレット（`?secret=`） |
| `GET /api/v1/*`（集計8本） | APIキー（`requireApiKey`） |
| `GET /api/v1/openapi.yaml` | なし |
