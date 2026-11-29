import type { Step } from 'react-joyride'

export const globalSteps: Step[] = [
  {
    target: '[data-tour="sidebar"]',
    title: 'サイドバー',
    content:
      'アプリの各機能にはサイドバーからアクセスできます。折りたたみ/展開も可能です。',
    placement: 'right',
  },
  {
    target: '[data-tour="nav-dashboard"]',
    title: 'ダッシュボード',
    content:
      'プロジェクト別アサイン、売上予算、メンバー別アサイン、充足率などの全体像を確認できます。',
    placement: 'right',
  },
  {
    target: '[data-tour="nav-team"]',
    title: 'チーム',
    content: '部門・課の組織階層を管理し、メンバーの登録・単価設定を行います。',
    placement: 'right',
  },
  {
    target: '[data-tour="nav-projects"]',
    title: 'プロジェクト',
    content:
      'プロジェクトの登録・ステータス管理を行います。確度（S/A/B/C）で受注見込みを管理できます。',
    placement: 'right',
  },
  {
    target: '[data-tour="nav-workspace"]',
    title: 'ワークスペース',
    content:
      '1つのプロジェクトを掘り下げる画面です。サマリー・見積・WBS・スケジュール・アサインを上部のタブで切り替えます。選んだプロジェクトはタブを移っても引き継がれます。',
    placement: 'right',
  },
  {
    target: '[data-tour="theme-toggle"]',
    title: 'テーマ切替',
    content: 'ライトモードとダークモードを切り替えられます。',
    placement: 'right',
  },
  {
    target: '[data-tour="settings-button"]',
    title: '管理画面',
    content:
      '全社設定（年度開始月・概算単価・しきい値）、マスタ（技術タグ・所属会社・テンプレート）、データ管理（エクスポート・スナップショット）をまとめた管理画面へ移動します。',
    placement: 'right',
  },
]
