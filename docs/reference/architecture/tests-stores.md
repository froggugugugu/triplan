---
type: document
title: "テスト一覧: ストア"
description: "src/stores/__tests__/ にあるZustandストアのテストファイルごとに、検証対象と反証ケースを一覧にする。"
tags: [reference, architecture, testing, vitest, zustand, stores]
status: stable
sources:
  - resource: "リポジトリ実装（main・コミット 557e48d 時点）"
generated: { by: claude-code/claude-fable-5-2, at: 2026-11-29T22:58:05Z }
---

> [`docs/architecture.md`](../../architecture.md) から分割した詳細リファレンス。常時ロードされないため、必要なときにこのファイルを直接Readする。

テストはコロケーション方式で各モジュールの `__tests__/` ディレクトリに配置。

### ストアテスト（`src/stores/__tests__/`）

| テストファイル              | 対象                                           |
| --------------------------- | ---------------------------------------------- |
| `app-store.test.ts`         | app-storeのテーマ適用（html classの付け外し・systemはクラスを付けない）・フォントサイズ（CSS変数への反映・上限/下限で止まる）・金額表示トグル・初期設定ウィザードの開閉・`initialize`（保存済み年度の取り込みとDOM適用）。**反証**: 年度変更は永続化層へ伝えるが年度開始月は伝えない（表示だけ変わって保存が追従しない事故の防止）。全画面に効く基盤でありながら分岐カバレッジ29%だったため |
| `assignment-note-store.test.ts` | 体制メモ・アサインスナップショットのCRUD。楽観的更新とidの安定性・サーバー確定値（authorName/updatedAt）の反映・失敗時のロールバック。**反証**: 2回続けて更新でき2回目の期待値がサーバー確定値になる（楽観ロックの回帰）／配分が全て0のアサインは記録しない／他案件を混ぜない／更新アクションを持たない（記録は追記専用）／読み取りの403は通知せず500は通知する |
| `assignment-store.test.ts`  | assignment-storeのCRUD（`DataAdapter`経由・楽観的更新、`upsertAssignment`のprojectId×taskId×memberId複合キーでのupsert・idの安定性、`deleteByTask`の一括削除ロールバック含む）・月次集計・実績の例外入力`updateActualMonthlyValue`（**反証**: null=キー削除（計画どおりへ戻す）・計画と同値の入力もキー削除・実績は1.0人月超も記録できる（上限でブロックしない））・計画外実績`addActualEntry`（既存レコードがあれば新規作成せず例外入力へ委譲・作成失敗ロールバック、P1-a）・**月次締めガード**（P1-b。**反証**: 締め済み月は実績・計画とも変更拒否／upsertの差分判定=締め月キーが不変なら他月編集は通る／締め月に値を持つ新規作成・削除の拒否／解除後は再び編集できる=永続ロックでない） |
| `actuals-store.test.ts`     | actuals-storeの確定マーク`confirmMonth`（新規create/再確定update分岐・idの安定性・**反証**: 再確定でも1レコードのまま重複作成しない・作成/更新失敗時のロールバック+トースト・締め済み月への確定拒否）・取込履歴`addImportLog`（追記・失敗ロールバック）・月次締め`closeMonth`/`reopenMonth`（P1-b。**反証**: 既に締め済みの再closeは無効・空白理由では解除不可・close→reopen→closeの履歴から現況導出・作成失敗時は締め状態ごとロールバック・履歴は追記専用で解除しても消えない）・`loadActualsData`・`getConfirmation`（P1-a）・日次管理の索引`dailyManagedMonths`（localモードでは読みに行かず常に日次管理でない／所有の変化の適用で担当者×月の組が増減する／変化が空ならstateを作り直さない） |
| `budget-store.test.ts`      | budget-storeのCRUD（`DataAdapter`経由・楽観的更新、7エンティティ全て。17ストアのDataAdapter配線・第14弾＝最終ストア。`persistChangedDivisionBudgets`による連動`DivisionBudget.initialAmount`再計算の差分永続化、`deleteAiUsageProvider`の404耐性含む。`estimatedUnitPrice`/`defaultCoefficient`/`projectCoefficients`/`exchangeRateHistory`は引き続き`jsonStorage`経由＝EntityMap対象外の既知の制約）・予算調整（その他予算変更、adjustmentType増額/減額でgetDivisionBudgetTotalへの加減算）/内訳の更新削除・月次実績アクション・initialAmount自動再計算・概算単価・部門予算俯瞰セレクタ（担当部門一致案件のWBS概算予算額projectWbsEstimateTotal、BudgetBreakdown.projectId紐付け済み案件の二重計上除外含む）・AiUsageMemberAllocation.actualAmount/bufferActualAmount変更時の部門全体・プロバイダ未分類AiUsageEntry.actualAmountへの自動同期（メンバー配分自身のproviderIdに関わらず同期先はプロバイダ非依存を維持し、プロバイダ別に手動入力した実績額との二重計上を防ぐことの反証含む）・providerId軸付きgetOrCreateAiUsageMemberAllocations/bulkSetAiUsageMemberMonthlyBudget・BufferAmount（メンバー・プロバイダ単位の絞り込み）・為替レート履歴（setExchangeRateの月起点追記/上書き、getApplicableExchangeRate、AI利用費＄→万円換算、為替レート変更時の全部門initialAmount再計算）・AiUsageProvider CRUD（sortOrder部門内連番、削除時の紐づくAiUsageEntryカスケード削除・initialAmount再計算）・providerId込みのsetAiUsageBudget/setAiUsageActual（新規作成/上書き分岐、複数プロバイダ横断の合算）・getAiUsageBudgetAmountForMonthの複数プロバイダ合算・後方互換（プロバイダ未登録時の単一エントリ運用が不変であること）。組織の呼称（orgLevel1Label/orgLevel2Label）: 未設定時の既定値・trim保存。**反証**: 空白のみ/21文字以上は状態も保存も変えない／永続化失敗でロールバック |
| `companies-store.test.ts`   | 楽観ロック（画面が見ていた版のupdatedAtを第4引数で送る。**反証**: 競合（412）はロールバックしたうえで「他のユーザーが先に更新しました」と通知／競合以外は従来どおりの文言で原因を表示）。companies-storeのCRUD（`DataAdapter`経由・楽観的更新。仮id→確定idの差し替え、追加/更新/削除失敗時のロールバック+トースト表示、`loadCompanies`の非同期読み込み）・削除時のメンバーcompanyIdカスケード。の17ストアDataAdapter配線の第1弾（`docs/project.md`の「データ永続化のデュアルバックエンド化」参照） |
| `csv-mapping-store.test.ts` | csv-mapping-storeのCRUD（`DataAdapter`経由・楽観的更新・idの安定性・失敗ロールバック）・`getProfilesForSource`（sourceKey×direction絞り込み・名前順）。 |
| `document-template-store.test.ts` | document-template-storeのCRUD（`DataAdapter`経由・楽観的更新・idの安定性・失敗時ロールバック）・`seedStandardDocumentTemplates`（マスタ33件を固定UUIDのままシード。**反証**: DataAdapter上に既存データがあればシードしない／同一tick内2回呼び出しでも重複しない／シード中1件失敗時はその1件のみロールバック／**load→seed→loadの順で呼ばれても2周目のloadの空配列set()がシード結果を消さない**＝StrictMode二重マウント競合の回帰テスト、実ブラウザE2Eで発見しupsert反映で修正）・`getDocumentTemplateById`。 |
| `estimate-store.test.ts`    | estimate-storeの`recordEstimate`（版の自動採番・案件ごとに独立・クライアント生成idの安定性・FP法の根拠と人時/FPの凍結・takenAt省略時は現在時刻）・`revokeLatestEstimate`（最新版のみ削除・他案件非干渉・削除失敗ロールバック）・セレクタ。**反証**: 整合しない入力（完了以外の実績）は何も書かずnullを返して通知する（楽観的に追加して静かに戻る、を避ける）／作成失敗時のロールバック／サーバー確定値（authorNameのスタンプ）をローカルへ反映する |
| `efforts-store.test.ts`     | efforts-storeの`upsertEffort`（`DataAdapter`経由の楽観的更新、upsert: 新規作成/既存更新の分岐・idの安定性・追加/更新失敗時のロールバック）・`deleteEffort`/`deleteByProject`（対象なし時はDataAdapter非呼び出しの反証含む）・`getByProject`/`getByProjectAndColumn`セレクタ。ストアDataAdapter配線の第3弾（本ストアは元々専用テストファイルが存在しなかったため新規作成） |
| `members-store.test.ts`     | members-storeのCRUD（`DataAdapter`経由・楽観的更新、idの安定性、失敗時のロールバック含む）・役割マスタ・セレクタ |
| `personnel-plan-store.test.ts` | personnel-plan-storeの4固定区分管理（`DataAdapter`経由・楽観的更新、getOrCreateAllCategoriesの同期契約維持・idの安定性・失敗時ロールバック含む）・月別予定人数・実績人数の更新、実績人数自動算出セレクタ |
| `billing-milestone-store.test.ts` | billing-milestone-storeのCRUD（`DataAdapter`経由・楽観的更新・idの安定性・追加/更新失敗時のロールバック）、ステータス遷移（予定→検収済→請求済→入金済）、`getByProject`（検収予定日昇順・他案件除外） |
| `change-request-store.test.ts` | change-request-storeのCRUD・承認/却下。**反証**: 承認時に受注額差分・新納期がProjectへ自動反映される（減額は0未満にならない）／工数差分だけのCRを承認してもProjectは不変（自動反映しない設計）／pending以外は再承認できない（二重反映防止）／承認済みCRは削除できない（追跡性の保持） |
| `project-baseline-store.test.ts` | project-baseline-storeの`freezeBaseline`・`revokeLatestBaseline`（最新版のみ削除・v1まで取り消すと未凍結へ・他案件非干渉・削除失敗時ロールバック）（版の自動採番＝案件ごとに独立、`DataAdapter`経由の楽観的更新・クライアント生成idの安定性、スナップショット保持、approvedAt省略時の当日補完、作成失敗時のロールバック）・`loadProjectBaselines`・`getActiveBaseline`/`getBaselineHistory`セレクタ。**反証**: 他案件のベースラインを有効版として返さない（PVが別案件の計画で引かれる事故の回帰テスト） |
| `project-progress-store.test.ts` | project-progress-storeの`setWeeklyProgress`（upsert: 新規作成・既存週上書き・他週非干渉。`DataAdapter`経由の楽観的更新・確定idの安定性・追加/更新失敗時のロールバック含む）・`getProjectProgressEntry`セレクタ |
| `projects-store.test.ts`    | projects-storeのCRUD（`DataAdapter`経由・楽観的更新、`addProject`戻り値idの同期的な連鎖利用（`applyWbsTemplate`のparentId連鎖を支える契約）・`updateProjectsBatch`の`bulkUpdate()`初採用・deleteProjectの再帰カスケード削除、失敗時ロールバック含む）・ツリー管理。**反証**: 子孫のremove()が404で失敗してもロールバックしない（親の`ON DELETE CASCADE`で既に削除済み扱い、実Postgresで発見したバグの回帰テスト） |
| `risk-store.test.ts`        | risk-storeのCRUD（`DataAdapter`経由・楽観的更新、クライアント生成idの安定性・追加/更新/削除失敗時のロールバック・楽観ロック期待値=2回目の更新がサーバー確定値を送る回帰反証・存在しないidの更新は何もしない・他案件のリスクを混ぜないセレクタ。非公開の設計文書） |
| `org-design-store.test.ts` | 案の作成（現組織の複製）・複製・改名・保存（楽観ロック期待値）・削除。**反証**: 案の作成・移動で本番の課・所属が変わらない／作成・保存・削除の失敗でロールバック／空白だけの名前は拒否 |
| `member-preference-store.test.ts` | 1担当者1件のupsert・削除。**反証**: 了解日なしは保存せずアダプタを呼ばない／作成・削除失敗でロールバック |
| `schedule-settings-store.test.ts` | schedule-settings-storeの`loadScheduleSettings`（`DataAdapter`経由の読み込み、旧Zustand persistキー`schedule-settings-storage`からのレガシー移行: DataAdapter側0件かつレガシーキーにデータがある場合のみ移行・複数案件分の一括移行・DataAdapter側に既存データがある場合は移行しない反証・不正JSON形式の防御的処理・同一tick内2回呼び出しでも移行は1回のみ実行される反証（single-flightガード）・移行失敗時のロールバック）・`getSettings`（未登録案件はデフォルト設定にフォールバック）・`updatePhaseName`/`togglePhaseEnabled`/`reorderPhase`（楽観的更新、既存レコードなら該当工程のみ更新・他工程非干渉、別案件非干渉、失敗時ロールバック、reorderPhaseの不正な工程キー指定は無変更の反証）。17ストアDataAdapter配線の第11弾 |
| `skill-store.test.ts`       | skill-storeの`skillEvaluations`/`skillRoadmapGoals`追記専用CRUD（`DataAdapter`経由・楽観的更新、idの安定性、追加失敗時のロールバック含む）・現在レベル/現在目標導出セレクタ |
| `task-sync-store.test.ts`   | task-sync-storeの`addTaskSyncLog`（追記・idの安定性・失敗ロールバック+トースト）・`loadTaskSyncLogs` |
| `team-store.test.ts`        | team-storeのCRUD（`DataAdapter`経由・楽観的更新、addDivision→addSection連鎖のidの安定性、削除失敗時のロールバック含む）・カスケード削除。**反証**: 子課のremove()が404で失敗してもロールバックしない（部門の`ON DELETE CASCADE`で既に削除済み扱い、でprojects-store.tsと同型のバグを発見し既存コードも合わせて修正） |
| `wbs-settings-store.test.ts` | wbs-settings-storeの`loadWbsSettings`（`DataAdapter`経由の読み込み、旧Zustand persistキー`wbs-settings-storage`からのレガシー移行、schedule-settings-store.test.tsと同型のケース一式）・`getSettings`・`updateColumnName`（楽観的更新・既存レコードなら該当列のみ更新）・`toggleColumnEnabled`・`moveColumn`（先頭列のup等、範囲外操作は無変更でレコードも新規作成しない反証）・`updateLevelColor`（範囲外レベル6は無変更の反証）。17ストアDataAdapter配線の第11弾 |
| `wbs-template-store.test.ts` | wbs-template-storeのCRUD（`DataAdapter`経由・楽観的更新、idの安定性、追加/更新/削除失敗時のロールバック含む）・seedStandardTemplate（DataAdapter上0件時のみシード、既存データがある場合・ローカルstateが未ロードの場合いずれもシードしない反証、`resetWbsTemplateSeedGuardForTesting()`でモジュールスコープの重複防止ガードをテスト間リセット、**load→seed→loadのStrictMode二重マウント競合でもシード結果が消えない反証**＝document-template-storeで発見した同型バグの水平展開）。ストアDataAdapter配線の第4弾 |
| `closed-month-notice.test.ts` | 締め済み月の変更拒否トースト（`notifyClosedMonth`）。アサインと日次の作業記録で共通の文言（「YYYY-MMは締め済みのため変更できません」＋締め解除の案内）を`destructive`で通知する |
| `daily-record-store.test.ts` | 日次の作業記録のストア。担当者×期間の読込（サーバーの基準日・タイムゾーン）・作成／変更／削除の楽観的更新・応答の再集計結果をアサイン／案件／日次管理の索引へ反映。**反証**: 古い読込の応答で上書きしない／local モードでは何もしない／失敗時は枠だけ戻しアサインに触れない／重なる時間・締め済み月（月またぎの片側でも）は通信せずに止める（接するだけ・自分自身の伸縮は通す）／**応答を待たずに続けて2回変えても2回目は1回目の確定後の更新時刻を期待値にする（412にならない）・1回目の確定で表示が巻き戻らない**／メモを空にすると表示から消える。ガード7か所は外すと落ちることを確認済み |
