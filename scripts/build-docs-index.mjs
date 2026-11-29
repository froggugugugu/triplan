#!/usr/bin/env node
/**
 * docs/ の各フォルダの一覧（index.md）と、TechDocs 用 mkdocs.yml の nav を、
 * 各文書の frontmatter（title / description）から作り直す。`npm run docs:index` で実行する。
 *
 * - index.md は OKF v0.2 の「ディレクトリの一覧」。frontmatter を持たない
 *   （ルートだけ `okf_version` を持つ）
 * - 並び順は下の SECTIONS で決める。ここに無い文書は各フォルダの末尾へ自動で足す
 *   （文書を足したら、このスクリプトを回すだけで一覧と nav に載る）
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DOCS = join(ROOT, 'docs')

/**
 * フォルダごとの見出しと並び順。`groups` の各要素は [見出し, ファイル名（拡張子なし）の配列]。
 * @type {{ dir: string, title: string, summary: string, groups: [string, string[]][] }[]}
 */
const SECTIONS = [
  {
    dir: 'guide',
    title: '利用ガイド',
    summary: '利用者向け。画面ごとの使い方と運用の流れ',
    groups: [
      [
        'はじめに',
        ['overview', 'project-management', 'concept', 'getting-started'],
      ],
      [
        '使い方',
        ['planning', 'estimation', 'budget', 'actuals', 'my-work', 'commerce'],
      ],
      [
        '連携と管理',
        ['integration', 'external-tools-setup', 'admin', 'self-host'],
      ],
    ],
  },
  {
    dir: 'ipa',
    title: '工程別ドキュメント（IPA 準拠）',
    summary: '実装から起こした工程別の文書。要件定義・設計・テスト・移行・運用',
    groups: [
      ['全体', ['document-map']],
      [
        '要件定義',
        [
          'business-requirements',
          'functional-requirements',
          'non-functional-requirements',
        ],
      ],
      [
        '基本設計',
        [
          'system-architecture',
          'screen-design',
          'report-design',
          'batch-design',
          'database-design',
          'external-interface-design',
        ],
      ],
      ['詳細設計', ['detailed-design', 'development-policy']],
      [
        'テスト',
        [
          'test-policy',
          'unit-test-plan',
          'integration-test-plan',
          'system-test-plan',
          'security-test-plan',
          'performance-test-plan',
        ],
      ],
      [
        '移行・運用・リリース',
        ['data-migration-plan', 'operation-design', 'release-checklist'],
      ],
    ],
  },
  {
    dir: 'reference/project',
    title: '機能リファレンス',
    summary: 'ルーティング・ストア・機能別の仕様と設計判断・永続化',
    groups: [
      [
        '機能リファレンス',
        [
          'routing',
          'stores',
          'features-evm-commerce',
          'features-integration',
          'features-auth-governance',
          'persistence',
        ],
      ],
    ],
  },
  {
    dir: 'reference/architecture',
    title: '構成とテスト一覧',
    summary: 'ディレクトリ構成の詳細と、テストファイルの一覧',
    groups: [
      [
        'ディレクトリ構成',
        [
          'directory-features-a',
          'directory-features-b',
          'directory-shared',
          'server',
        ],
      ],
      [
        'テスト一覧',
        [
          'tests-stores',
          'tests-features',
          'tests-shared',
          'tests-infra-server',
          'tests-e2e',
        ],
      ],
    ],
  },
  {
    dir: 'reference/data-model',
    title: 'データモデル',
    summary: 'スキーマのフィールド仕様・バリデーションルール・DB スキーマ',
    groups: [
      [
        'スキーマ',
        [
          'schemas-org-assignment',
          'schemas-schedule-wbs-master',
          'schemas-budget',
          'schemas-evm-commerce-actuals',
          'database',
        ],
      ],
      ['ルールと DB', ['validation-rules', 'drizzle']],
    ],
  },
  {
    dir: 'reference/patterns',
    title: '規約と過去の問題事例',
    summary: 'UI 規約・デザインシステムと、分野別の落とし穴',
    groups: [
      ['規約', ['design-system', 'numeric-input-ui']],
      [
        '過去の問題事例',
        [
          'pitfalls-ui-grid',
          'pitfalls-stores-persistence',
          'pitfalls-testing',
          'pitfalls-server-auth',
          'pitfalls-tooling-deps',
          'pitfalls-domain-design',
        ],
      ],
    ],
  },
]

/** 開発者向けの索引（常時ロードされる4ファイル）。ルートの一覧と nav に並べる */
const CORE = ['project', 'architecture', 'data-model', 'development-patterns']

function frontmatter(path) {
  const text = readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
  const end = text.indexOf('\n---\n', 3)
  if (!text.startsWith('---\n') || end === -1) {
    throw new Error(`frontmatter が無い: ${path}`)
  }
  const pick = (key) => {
    const match = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(text.slice(4, end))
    return (match?.[1] ?? '').replace(/^["']|["']$/g, '').trim()
  }
  const meta = { title: pick('title'), description: pick('description') }
  if (!meta.title || !meta.description) {
    throw new Error(`title か description が無い: ${path}`)
  }
  return meta
}

/** SECTIONS の並びに、載っていない文書を末尾へ足したもの */
function resolveGroups(section) {
  const dir = join(DOCS, section.dir)
  const present = new Set(
    readdirSync(dir)
      .filter((name) => name.endsWith('.md') && name !== 'index.md')
      .map((name) => name.slice(0, -3)),
  )
  const listed = new Set(section.groups.flatMap(([, names]) => names))
  const groups = section.groups
    .map(([heading, names]) => [heading, names.filter((n) => present.has(n))])
    .filter(([, names]) => names.length > 0)
  const rest = [...present].filter((name) => !listed.has(name)).sort()
  if (rest.length > 0) groups.push(['その他', rest])
  return groups
}

/** 一覧の1行。題名の角括弧は、リンクの記法と衝突しないようにエスケープする */
const entry = (link, { title, description }) =>
  `* [${title.replace(/[[\]\\]/g, '\\$&')}](${link}) - ${description}`

const yamlString = (value) => JSON.stringify(value)

/** @type {string[]} */
const nav = ['nav:', '  - ホーム: index.md']
/** @type {string[]} */
const rootLines = ['---', 'okf_version: "0.2"', '---', '']

function addSection(section, depth) {
  const pad = '  '.repeat(depth)
  const lines = []
  nav.push(`${pad}- ${yamlString(section.title)}:`)
  nav.push(`${pad}    - 一覧: ${section.dir}/index.md`)
  for (const [heading, names] of resolveGroups(section)) {
    lines.push(`# ${heading}`, '')
    for (const name of names) {
      const meta = frontmatter(join(DOCS, section.dir, `${name}.md`))
      lines.push(entry(`${name}.md`, meta))
      nav.push(
        `${pad}    - ${yamlString(meta.title)}: ${section.dir}/${name}.md`,
      )
    }
    lines.push('')
  }
  writeFileSync(join(DOCS, section.dir, 'index.md'), lines.join('\n'))
}

const bySlug = Object.fromEntries(SECTIONS.map((s) => [s.dir, s]))

rootLines.push('# 利用者向け', '')
rootLines.push(
  `* [${bySlug.guide.title}](guide/index.md) - ${bySlug.guide.summary}`,
  '',
)
addSection(bySlug.guide, 1)

rootLines.push('# 工程別ドキュメント', '')
if (existsSync(join(DOCS, 'ipa'))) {
  rootLines.push(
    `* [${bySlug.ipa.title}](ipa/index.md) - ${bySlug.ipa.summary}`,
    '',
  )
  addSection(bySlug.ipa, 1)
}

rootLines.push('# 開発者向け', '')
nav.push('  - 開発者向け:')
for (const name of CORE) {
  const meta = frontmatter(join(DOCS, `${name}.md`))
  rootLines.push(entry(`${name}.md`, meta))
  nav.push(`      - ${yamlString(meta.title)}: ${name}.md`)
}
rootLines.push(
  '* [詳細リファレンス](reference/index.md) - 機能・構成・データモデル・規約の詳細',
  '',
)

const referenceLines = ['# 詳細リファレンス', '']
nav.push('  - 詳細リファレンス:', '      - 一覧: reference/index.md')
for (const section of SECTIONS.filter((s) => s.dir.startsWith('reference/'))) {
  const slug = section.dir.slice('reference/'.length)
  referenceLines.push(
    `* [${section.title}](${slug}/index.md) - ${section.summary}`,
  )
  addSection(section, 3)
}
writeFileSync(
  join(DOCS, 'reference', 'index.md'),
  `${referenceLines.join('\n')}\n`,
)
writeFileSync(join(DOCS, 'index.md'), `${rootLines.join('\n')}`)

const mkdocsPath = join(ROOT, 'mkdocs.yml')
const marker =
  '# --- ここから下は scripts/build-docs-index.mjs が生成する（手で編集しない） ---'
const current = readFileSync(mkdocsPath, 'utf8').replace(/\r\n/g, '\n')
const head = current.includes(marker)
  ? current.slice(0, current.indexOf(marker))
  : `${current.trimEnd()}\n\n`
writeFileSync(mkdocsPath, `${head}${marker}\n${nav.join('\n')}\n`)

console.log('docs の一覧と mkdocs.yml の nav を更新しました')
