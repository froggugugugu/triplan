#!/usr/bin/env node
/**
 * docs/ の検査（依存パッケージなし）。`npm run docs:check` で実行する。
 *
 * 1. OKF v0.2（Open Knowledge Format）の書式
 *    - 各文書は YAML frontmatter で始まり `type` を持つ
 *    - `status` は draft / stable / deprecated のどれか
 *    - `sources` の各要素は `resource` を持つ
 *    - `index.md`（一覧）と `log.md`（更新履歴）は frontmatter を持たない
 *      （ルートの index.md だけは `okf_version` を持てる）
 * 2. このリポジトリの規約
 *    - 本文に h1 を書かない（題名は frontmatter の `title`）
 *    - `title` と `description` を必ず書く
 *    - 常時ロードされる4ファイルは非空行300行以内
 * 3. TechDocs（MkDocs）で壊れないこと
 *    - 相対リンクと画像の参照先が docs/ の中に実在する
 *    - `/` 始まりのリンクを使わない
 *    - すべての文書が mkdocs.yml の nav に載っている
 *
 * 仕様: https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DOCS = join(ROOT, 'docs')
const STATUSES = new Set(['draft', 'stable', 'deprecated'])
const RESERVED = new Set(['index.md', 'log.md'])
const ALWAYS_LOADED = [
  'project.md',
  'architecture.md',
  'data-model.md',
  'development-patterns.md',
]
const MAX_NON_EMPTY_LINES = 300

/** @type {string[]} */
const errors = []
const fail = (file, message) => errors.push(`${file}: ${message}`)

/** 改行を LF にそろえて読む（Windows の autocrlf で CRLF になっていても同じ結果にする） */
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n')

/** docs/ 配下の全ファイル（大文字小文字まで一致するかを見るため。Linux のビルドは区別する） */
function listAll(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? [path, ...listAll(path)] : [path]
  })
}

function listMarkdown(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...listMarkdown(path))
    else if (name.endsWith('.md')) out.push(path)
  }
  return out.sort()
}

/** frontmatter と本文に分ける。frontmatter が無ければ `fm` は null */
function split(text) {
  if (!text.startsWith('---\n')) return { fm: null, body: text }
  const end = text.indexOf('\n---\n', 3)
  if (end === -1) return { fm: null, body: text }
  return { fm: text.slice(4, end), body: text.slice(end + 5) }
}

/** トップレベルのキーと、その下にぶら下がる行を取り出す（検査に要る分だけの簡易パーサー） */
function topLevel(fm) {
  /** @type {Map<string, { value: string, children: string[] }>} */
  const keys = new Map()
  let current = null
  for (const line of fm.split('\n')) {
    const match = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line)
    if (match) {
      current = { value: match[2], children: [] }
      keys.set(match[1], current)
    } else if (current && line.trim() !== '') {
      current.children.push(line)
    }
  }
  return keys
}

const unquote = (value) => value.replace(/^["']|["']$/g, '').trim()

/**
 * YAML として読み違えられる書き方を弾く（パーサーを入れずに済ませるための制限）。
 * 引用符なしの値に「: 」「 #」や、YAML の記号で始まる値を書かない。二重引用符の中に \\ を書かない
 */
function unsafeScalar(raw) {
  const value = raw.trim()
  if (value === '') return null
  if (/^".*"$/.test(value)) {
    return value.slice(1, -1).includes('\\') || value.slice(1, -1).includes('"')
      ? '二重引用符の中に \\ や " がある'
      : null
  }
  if (/^'.*'$/.test(value)) {
    return value.slice(1, -1).includes("'") ? "引用符の中に ' がある" : null
  }
  if (/^[[\]{}*&!%@`>|"'#-]/.test(value))
    return 'YAML の記号で始まる（引用符で囲む）'
  if (/: | #|:$/.test(value)) return '「: 」や「 #」を含む（引用符で囲む）'
  return null
}

/** コードブロックとインラインコードを除いた本文（見出し・リンクの検査用） */
function withoutCode(body) {
  let inFence = false
  return body
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence
        return ''
      }
      return inFence ? '' : line.replace(/`[^`]*`/g, '')
    })
    .join('\n')
}

function checkFrontmatter(file, fm) {
  const keys = topLevel(fm)
  const get = (key) => unquote(keys.get(key)?.value ?? '')

  for (const key of ['type', 'title', 'description', 'status']) {
    const reason = unsafeScalar(keys.get(key)?.value ?? '')
    if (reason) fail(file, `${key} の値が YAML として読み違えられる: ${reason}`)
  }
  if (!get('type')) fail(file, 'frontmatter に type が無い（OKF の必須項目）')
  if (!get('title')) fail(file, 'frontmatter に title が無い')
  const description = get('description')
  if (!description || description.includes('要記入')) {
    fail(file, 'description が空か、仮の値のまま')
  }
  const status = get('status')
  if (status && !STATUSES.has(status)) {
    fail(
      file,
      `status「${status}」は draft / stable / deprecated のどれでもない`,
    )
  }
  const sources = keys.get('sources')
  if (sources && sources.value !== '[]') {
    const entries = sources.children.filter((line) => /^\s*-\s/.test(line))
    if (entries.length === 0) fail(file, 'sources が空')
    // 各要素（`- ` で始まる行から次の `- ` まで）に resource があること
    const blocks = sources.children
      .join('\n')
      .split(/\n(?=\s*-\s)/)
      .filter((block) => block.trim() !== '')
    for (const block of blocks) {
      if (!/(^|\n)\s*(-\s+)?resource:\s*(?!""|'')\S/.test(block)) {
        fail(file, `sources の要素に resource が無い: ${block.trim()}`)
      }
    }
  }
  const generated = keys.get('generated')
  if (
    generated &&
    !/by:\s*\S/.test(generated.value + generated.children.join(' '))
  ) {
    fail(file, 'generated に by が無い')
  }
}

function checkLinks(file, absolute, body) {
  const pattern = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
  for (const match of withoutCode(body).matchAll(pattern)) {
    const target = match[1]
    if (/^([a-z][a-z0-9+.-]*:|#)/i.test(target)) continue
    if (target.startsWith('/')) {
      fail(file, `「/」始まりのリンクは MkDocs で壊れる: ${target}`)
      continue
    }
    let path = target.split('#')[0]
    try {
      path = decodeURIComponent(path)
    } catch {
      // 不正な % エンコードは、そのままの文字列で実在を確かめる
    }
    if (path === '') continue
    const resolved = normalize(join(dirname(absolute), path))
    if (resolved !== DOCS && !resolved.startsWith(DOCS + sep)) {
      fail(file, `docs/ の外へのリンクは TechDocs で切れる: ${target}`)
    } else if (!allPaths.has(resolved)) {
      fail(file, `リンク先が無い: ${target}`)
    }
  }
}

const files = listMarkdown(DOCS)
const allPaths = new Set(listAll(DOCS))
for (const absolute of files) {
  const file = relative(ROOT, absolute)
  const name = absolute.split(sep).at(-1)
  const { fm, body } = split(read(absolute))

  if (RESERVED.has(name)) {
    const isRootIndex = absolute === join(DOCS, 'index.md')
    const extra = fm
      ? [...topLevel(fm).keys()].filter((key) => key !== 'okf_version')
      : []
    if (fm && (!isRootIndex || extra.length > 0)) {
      fail(
        file,
        'index.md / log.md は frontmatter を持たない（ルートの okf_version だけ可）',
      )
    }
  } else if (fm === null) {
    fail(file, 'YAML frontmatter で始まっていない')
  } else {
    checkFrontmatter(file, fm)
    if (/^# /m.test(withoutCode(body))) {
      fail(
        file,
        '本文に h1 がある（題名は frontmatter の title に書き、本文は h2 から）',
      )
    }
  }
  checkLinks(file, absolute, body)
}

// 各フォルダの index.md（一覧）が、同じフォルダの文書をすべて挙げていること
for (const absolute of files) {
  const name = absolute.split(sep).at(-1)
  const index = join(dirname(absolute), 'index.md')
  if (RESERVED.has(name) || dirname(absolute) === DOCS) continue
  if (!existsSync(index)) {
    fail(
      relative(ROOT, dirname(absolute)),
      'フォルダに index.md が無い（scripts/build-docs-index.mjs の SECTIONS へフォルダを足して npm run docs:index）',
    )
    continue
  }
  if (!read(index).includes(`](${name})`)) {
    fail(
      relative(ROOT, index),
      `一覧に載っていない: ${name}（npm run docs:index で作り直す）`,
    )
  }
}

for (const name of ALWAYS_LOADED) {
  const path = join(DOCS, name)
  if (!existsSync(path)) continue
  const count = read(path)
    .split('\n')
    .filter((line) => line.trim() !== '').length
  if (count > MAX_NON_EMPTY_LINES) {
    fail(`docs/${name}`, `非空行が${count}行（上限${MAX_NON_EMPTY_LINES}行）`)
  }
}

const mkdocs = join(ROOT, 'mkdocs.yml')
if (existsSync(mkdocs)) {
  const nav = new Set(
    read(mkdocs)
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .map((line) => /(?:^|[\s:"'])([^\s:"']+\.md)["']?\s*$/.exec(line)?.[1])
      .filter(Boolean),
  )
  for (const absolute of files) {
    const path = relative(DOCS, absolute).split(sep).join('/')
    if (!nav.has(path)) fail('mkdocs.yml', `nav に載っていない: ${path}`)
  }
  for (const path of nav) {
    if (!allPaths.has(join(DOCS, ...path.split('/')))) {
      fail('mkdocs.yml', `nav のファイルが無い: ${path}`)
    }
  }
} else {
  fail('mkdocs.yml', 'ファイルが無い（TechDocs の設定）')
}

if (errors.length > 0) {
  console.error(errors.join('\n'))
  console.error(
    `\ndocs の検査: ${errors.length}件の問題（${files.length}ファイル）`,
  )
  process.exit(1)
}
console.log(`docs の検査: 問題なし（${files.length}ファイル）`)
