import AxeBuilder from '@axe-core/playwright'
import {
  type APIRequestContext,
  expect,
  type Locator,
  type Page,
  test,
} from '@playwright/test'
import { installToastRecorder, loginAs, PERSONAS } from './personas'

/**
 * 日次の作業記録（マイワーク → 作業記録）。実ブラウザ・実API・実Postgresで、
 * 担当者本人が「予定表のように時間を記録する」一連の操作を確かめる。
 *
 * - 本人（協力会社の担当者）が、案件の札・空き時間のドラッグ・伸縮・移動で記録する
 * - 同じ時間に2つの枠は置けない
 * - 過ぎた日の枠は、月次実績へ集計される
 * - メモは本人だけが読める。管理職は代理入力できるが、本人のメモは読めない
 */

test.describe.configure({ mode: 'serial' })

const API = 'http://localhost:3101'
const PROJECT_CODE = 'DR01'
const PROJECT_NAME = '作業記録検証案件'
const PROJECT_LABEL = `${PROJECT_CODE} ${PROJECT_NAME}`
/** 時間軸の1分あたりの高さ（TimelineGrid の TIMELINE_PX_PER_MINUTE と同じ） */
const PX_PER_MINUTE = 0.8

/** 業務タイムゾーン（サーバーの既定）での今日からの相対日 */
function tokyoDate(offsetDays = 0): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  const base = Date.parse(`${parts}T00:00:00Z`) + offsetDays * 86_400_000
  return new Date(base).toISOString().slice(0, 10)
}

const TODAY = tokyoDate(0)
const TOMORROW = tokyoDate(1)
const YESTERDAY = tokyoDate(-1)

/** 過ぎた日の枠に本人が書くメモ（管理職の画面に出ないことを確かめるのにも使う） */
const PAST_NOTE = '結合試験の不具合を切り分けた'

let partnerMemberId = ''
let projectId = ''

async function adminApi(request: APIRequestContext) {
  const login = await request.post(`${API}/api/auth/login`, {
    data: {
      email: PERSONAS.admin.email,
      password: PERSONAS.admin.password,
    },
  })
  expect(login.ok()).toBe(true)
  const headers = {
    authorization: `Bearer ${(await login.json()).accessToken}`,
  }
  return {
    get: async (path: string) =>
      (await request.get(`${API}${path}`, { headers })).json(),
    post: async (path: string, data: unknown) => {
      const res = await request.post(`${API}${path}`, { headers, data })
      expect(res.ok(), `${path}: ${await res.text()}`).toBe(true)
      return res.json()
    },
    patch: async (path: string, data: unknown) => {
      const res = await request.patch(`${API}${path}`, { headers, data })
      expect(res.ok(), `${path}: ${await res.text()}`).toBe(true)
      return res.json()
    },
  }
}

/** 枠の名前（見えている順: 案件名 → 時刻 → 予定／実績） */
function blockName(time: string, label: string, kind = ''): RegExp {
  return new RegExp(`${label}\\s*${time}.*${kind}`)
}

/** その日の列 */
function dayColumn(page: Page, date: string): Locator {
  return page.locator(`[data-date="${date}"]`)
}

/** 列の中の、時刻（その日の0時からの分）の画面上の位置 */
async function pointAt(page: Page, date: string, minute: number) {
  const column = dayColumn(page, date)
  // 目的の時刻が見える位置までスクロールしてから座標を取る
  await page.getByTestId('timeline-scroll').evaluate(
    (el, top) => {
      el.scrollTop = top
    },
    Math.max(0, minute * PX_PER_MINUTE - 150),
  )
  const box = await column.boundingBox()
  if (!box) throw new Error(`列が見つかりません: ${date}`)
  return { x: box.x + box.width / 2, y: box.y + minute * PX_PER_MINUTE }
}

async function dragBetween(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x, (from.y + to.y) / 2, { steps: 4 })
  await page.mouse.move(to.x, to.y, { steps: 4 })
  await page.mouse.up()
}

async function openDay(page: Page, date: string) {
  await page.goto(`/daily-records?view=day&date=${date}`)
  await expect(dayColumn(page, date)).toBeVisible({ timeout: 15000 })
}

test('準備: 担当者・案件・アサインを用意し、協力会社の利用者を担当者へ紐づける', async ({
  request,
}) => {
  const api = await adminApi(request)
  const member = await api.post('/api/members', {
    name: 'E2E高橋（担当者）',
    sectionId: null,
    role: 'エンジニア',
    isActive: true,
    techTagIds: [],
    startDate: null,
    endDate: null,
    unitPriceHistory: [],
  })
  partnerMemberId = member.id
  const { users } = await api.get('/api/users')
  const partner = users.find(
    (u: { email: string }) => u.email === PERSONAS.partner.email,
  )
  await api.patch(`/api/users/${partner.id}`, { memberId: partnerMemberId })

  const project = await api.post('/api/projects', {
    code: PROJECT_CODE,
    name: PROJECT_NAME,
    parentId: null,
    level: 0,
    status: 'active',
    confidence: null,
  })
  projectId = project.id
  const task = await api.post('/api/projects', {
    code: `${PROJECT_CODE}-01`,
    name: '設計',
    parentId: projectId,
    level: 1,
    status: 'not_started',
    confidence: null,
  })
  // 昨日・今日・明日の月すべてに計画を置く（月をまたぐ日でも按分先がある）
  const months = [
    ...new Set([YESTERDAY, TODAY, TOMORROW].map((d) => d.slice(0, 7))),
  ]
  await api.post('/api/assignments', {
    projectId,
    taskId: task.id,
    memberId: partnerMemberId,
    monthlyValues: Object.fromEntries(months.map((m) => [m, 0.5])),
  })
})

test.describe('本人（協力会社の担当者）が自分の時間を記録する', () => {
  test('マイワークのタブから開き、案件の札を押して枠を作る。リロードしても残る', async ({
    page,
  }) => {
    await installToastRecorder(page)
    await loginAs(page, PERSONAS.partner)
    await page.getByRole('link', { name: 'マイワーク' }).click()
    await page
      .getByRole('navigation', { name: 'マイワークの画面' })
      .getByRole('link', { name: '作業記録' })
      .click()
    await expect(page.getByRole('heading', { name: '作業記録' })).toBeVisible()
    // 配下の画面にいる間も、サイドバーはマイワークを現在地として示す
    await expect(page.getByRole('link', { name: 'マイワーク' })).toHaveClass(
      /text-primary/,
    )

    await openDay(page, TOMORROW)
    // アサインのある案件が、札として並んでいる
    const palette = page.getByRole('region', { name: '案件のパレット' })
    await palette
      .getByRole('button', { name: new RegExp(PROJECT_NAME) })
      .click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('作業記録を追加')).toBeVisible()
    // 既定は 9:00 から1時間
    await expect(dialog.locator('#record-start')).toHaveValue('540')
    await expect(dialog.locator('#record-end')).toHaveValue('600')
    await dialog.getByRole('button', { name: '追加', exact: true }).click()
    await expect(dialog).not.toBeVisible()

    const block = dayColumn(page, TOMORROW).getByRole('button', {
      name: blockName('9:00〜10:00', PROJECT_LABEL, '予定'),
    })
    await expect(block).toBeVisible()

    await page.reload()
    await expect(block).toBeVisible({ timeout: 15000 })
  })

  test('空いている時間をドラッグして時間帯を決め、その場で案件を選んで作る', async ({
    page,
  }) => {
    await loginAs(page, PERSONAS.partner)
    await openDay(page, TOMORROW)
    // 13:00 から 14:30 までドラッグ
    const from = await pointAt(page, TOMORROW, 13 * 60)
    const to = { x: from.x, y: from.y + 90 * PX_PER_MINUTE }
    await dragBetween(page, from, to)

    const dialog = page.getByRole('dialog')
    await expect(dialog.locator('#record-start')).toHaveValue('780')
    await expect(dialog.locator('#record-end')).toHaveValue('870')
    // 案件の札を押すだけで、その時間帯の枠ができる
    await dialog.getByRole('button', { name: PROJECT_LABEL }).click()
    await expect(dialog).not.toBeVisible()
    await expect(
      dayColumn(page, TOMORROW).getByRole('button', {
        name: blockName('13:00〜14:30', PROJECT_LABEL),
      }),
    ).toBeVisible()
  })

  test('反証: 同じ時間に2つの枠は置けない（伸縮は隣で止まり、重なる移動は元へ戻る）', async ({
    page,
  }) => {
    await loginAs(page, PERSONAS.partner)
    await openDay(page, TOMORROW)
    const column = dayColumn(page, TOMORROW)
    // 10:00〜11:00 の未分類の枠を、空き時間のクリックで足す（クリックだけなら1時間）
    const click = await pointAt(page, TOMORROW, 10 * 60)
    await page.mouse.click(click.x, click.y)
    const dialog = page.getByRole('dialog')
    await expect(dialog.locator('#record-start')).toHaveValue('600')
    await dialog.getByRole('button', { name: '未分類で追加' }).click()
    await expect(
      column.getByRole('button', { name: blockName('10:00〜11:00', '未分類') }),
    ).toBeVisible()

    // 9:00〜10:00 の枠の下端を 11:30 まで引っ張っても、隣（10:00）で止まる＝変わらない
    const end = await pointAt(page, TOMORROW, 10 * 60)
    await dragBetween(
      page,
      { x: end.x, y: end.y - 2 },
      { x: end.x, y: end.y + 90 * PX_PER_MINUTE },
    )
    await expect(
      column.getByRole('button', {
        name: blockName('9:00〜10:00', PROJECT_LABEL),
      }),
    ).toBeVisible()

    // 9:00〜10:00 の枠を、13:00〜14:30 の枠の上（13:30）へ動かそうとしても戻る
    const body = await pointAt(page, TOMORROW, 9 * 60 + 30)
    await dragBetween(page, body, {
      x: body.x,
      y: body.y + 4 * 60 * PX_PER_MINUTE,
    })
    await expect(
      column.getByRole('button', {
        name: blockName('9:00〜10:00', PROJECT_LABEL),
      }),
    ).toBeVisible()
    await expect(page.getByRole('status').last()).toContainText(
      '他の枠と重なるため、元の位置へ戻しました',
    )

    // ダイアログで重なる時刻を選ぶと、理由が出て保存できない
    await column
      .getByRole('button', { name: blockName('10:00〜11:00', '未分類') })
      .press('Enter')
    await dialog.locator('#record-start').selectOption('570')
    await expect(dialog.getByRole('alert')).toContainText(
      '時間が重なっています',
    )
    await expect(dialog.getByRole('button', { name: '保存' })).toBeDisabled()
    await dialog.getByRole('button', { name: 'キャンセル' }).click()
  })

  test('枠を空いている時間へ動かし、下端を引いて伸ばす。キーボードでも動かせる', async ({
    page,
  }) => {
    await loginAs(page, PERSONAS.partner)
    await openDay(page, TOMORROW)
    const column = dayColumn(page, TOMORROW)

    // 未分類（10:00〜11:00）を 15:00 へ移動
    const body = await pointAt(page, TOMORROW, 10 * 60 + 30)
    await dragBetween(page, body, {
      x: body.x,
      y: body.y + 5 * 60 * PX_PER_MINUTE,
    })
    await expect(
      column.getByRole('button', { name: blockName('15:00〜16:00', '未分類') }),
    ).toBeVisible()

    // 下端を 17:00 まで伸ばす
    const edge = await pointAt(page, TOMORROW, 16 * 60)
    await dragBetween(
      page,
      { x: edge.x, y: edge.y - 2 },
      { x: edge.x, y: edge.y + 60 * PX_PER_MINUTE },
    )
    const stretched = column.getByRole('button', {
      name: blockName('15:00〜17:00', '未分類'),
    })
    await expect(stretched).toBeVisible()

    // キーボード: Alt+↓ を2回で30分うしろへ（まとめて1回保存される）
    await stretched.focus()
    await page.keyboard.press('Alt+ArrowDown')
    await page.keyboard.press('Alt+ArrowDown')
    const moved = column.getByRole('button', {
      name: blockName('15:30〜17:30', '未分類'),
    })
    await expect(moved).toBeVisible()
    await page.waitForTimeout(900)
    await page.reload()
    await expect(moved).toBeVisible({ timeout: 15000 })
  })

  test('メモを書くとリンクになり、枠を削除できる', async ({ page }) => {
    await loginAs(page, PERSONAS.partner)
    await openDay(page, TOMORROW)
    const column = dayColumn(page, TOMORROW)
    const block = column.getByRole('button', {
      name: blockName('9:00〜10:00', PROJECT_LABEL),
    })
    await block.press('Enter')
    const dialog = page.getByRole('dialog')
    await dialog
      .locator('#record-note')
      .fill('設計レビューの準備。資料 https://example.com/spec を読む')
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(dialog).not.toBeVisible()
    await expect(block.getByLabel('メモあり')).toBeVisible()

    await page.reload()
    await block.press('Enter')
    await expect(dialog.locator('#record-note')).toHaveValue(
      /設計レビューの準備/,
    )
    await dialog.getByRole('button', { name: 'キャンセル' }).click()

    // 未分類の枠を削除（確認つき）
    await column.getByRole('button', { name: /未分類/ }).press('Enter')
    await dialog.getByRole('button', { name: '削除' }).click()
    await dialog.getByRole('button', { name: '本当に削除する' }).click()
    await expect(dialog).not.toBeVisible()
    await expect(column.getByRole('button', { name: /未分類/ })).toHaveCount(0)
  })

  test('過ぎた日の枠は実績になり、月次実績（自分のアサイン行）へ集計される', async ({
    page,
    request,
  }) => {
    await loginAs(page, PERSONAS.partner)
    await openDay(page, YESTERDAY)
    const from = await pointAt(page, YESTERDAY, 9 * 60)
    await dragBetween(page, from, {
      x: from.x,
      y: from.y + 8 * 60 * PX_PER_MINUTE,
    })
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: PROJECT_LABEL }).click()
    await expect(dialog).not.toBeVisible()
    // 予定ではなく実績として表示される
    await expect(
      dayColumn(page, YESTERDAY).getByRole('button', {
        name: blockName('9:00〜17:00', PROJECT_LABEL, '実績'),
      }),
    ).toBeVisible()
    // その日の合計（見出し）と、時間軸の上の月の集計の両方に、保存と同時に出る
    await expect(
      page.getByRole('paragraph').filter({ hasText: /^8時間$/ }),
    ).toBeVisible()
    await expect(
      page
        .getByRole('region', { name: /の集計$/ })
        .getByRole('listitem')
        .filter({ hasText: PROJECT_LABEL }),
    ).toContainText('8時間（0.05')

    // 8時間 = 0.05人月（8時間・20日）が、その月の実績に入っている
    const api = await adminApi(request)
    const assignments = (await api.get('/api/assignments')) as Array<{
      memberId: string
      actualMonthlyValues: Record<string, number>
    }>
    const mine = assignments.filter((a) => a.memberId === partnerMemberId)
    const month = YESTERDAY.slice(0, 7)
    expect(
      mine.reduce((sum, a) => sum + (a.actualMonthlyValues[month] ?? 0), 0),
    ).toBeCloseTo(0.05, 5)
  })

  test('過ぎた日の枠を直すと月次実績がすぐに変わり、日記で月のまとめとメモを読み返せる', async ({
    page,
    request,
  }) => {
    await loginAs(page, PERSONAS.partner)
    await openDay(page, YESTERDAY)
    const column = dayColumn(page, YESTERDAY)
    await column
      .getByRole('button', {
        name: blockName('9:00〜17:00', PROJECT_LABEL, '実績'),
      })
      .press('Enter')
    const dialog = page.getByRole('dialog')
    await dialog.locator('#record-end').selectOption(String(15 * 60))
    await dialog.locator('#record-note').fill(PAST_NOTE)
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(dialog).not.toBeVisible()
    await expect(
      column.getByRole('button', {
        name: blockName('9:00〜15:00', PROJECT_LABEL, '実績'),
      }),
    ).toBeVisible()

    // 6時間 = 0.04人月（0.0375 を 0.01 刻みへ丸める）へ、保存と同時に変わっている
    const api = await adminApi(request)
    const month = YESTERDAY.slice(0, 7)
    await expect
      .poll(async () => {
        const assignments = (await api.get('/api/assignments')) as Array<{
          memberId: string
          actualMonthlyValues: Record<string, number>
        }>
        return assignments
          .filter((a) => a.memberId === partnerMemberId)
          .reduce((sum, a) => sum + (a.actualMonthlyValues[month] ?? 0), 0)
      })
      .toBeCloseTo(0.04, 5)

    // 日記: 月のまとめ（実績の時間・人月換算・計画）と、その日の読み下し
    await page.getByRole('button', { name: '日記', exact: true }).click()
    await expect(page).toHaveURL(/view=diary/)
    const summaryRow = page.getByRole('row', {
      name: new RegExp(PROJECT_LABEL),
    })
    await expect(
      summaryRow.getByRole('cell', { name: '6時間', exact: true }),
    ).toBeVisible({ timeout: 15000 })
    await expect(
      summaryRow.getByRole('cell', { name: '0.04', exact: true }),
    ).toBeVisible()
    await expect(
      summaryRow.getByRole('cell', { name: '0.50', exact: true }),
    ).toBeVisible()
    const diaryDay = page.getByTestId(`diary-day-${YESTERDAY}`)
    await expect(diaryDay).toContainText('9:00〜15:00')
    await expect(diaryDay).toContainText(PAST_NOTE)

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual(
      [],
    )

    // 日付から、その日の時間軸へ移れる
    await diaryDay.getByRole('button', { name: /の時間軸を開く/ }).click()
    await expect(page).toHaveURL(new RegExp(`date=${YESTERDAY}`))
    await expect(page).toHaveURL(/view=day/)
    await expect(dayColumn(page, YESTERDAY)).toBeVisible()
  })

  test('自分のアサインから、作業記録と今月のまとめへ移れる', async ({
    page,
  }) => {
    await loginAs(page, PERSONAS.partner)
    await page.goto('/my-work')
    await page.getByRole('link', { name: '今月のまとめ' }).click()
    await expect(page).toHaveURL(/\/daily-records\?view=diary/)
    await expect(page.getByRole('heading', { name: /のまとめ$/ })).toBeVisible({
      timeout: 15000,
    })
    await page.goto('/my-work')
    await page.getByRole('link', { name: '今日の作業を記録' }).click()
    await expect(dayColumn(page, TODAY)).toBeVisible({ timeout: 15000 })
  })

  test('アクセシビリティ: 画面とダイアログに WCAG 2.1 A/AA の違反が無い', async ({
    page,
  }) => {
    await loginAs(page, PERSONAS.partner)
    await page.goto(`/daily-records?date=${TOMORROW}`)
    await expect(dayColumn(page, TOMORROW)).toBeVisible({ timeout: 15000 })
    const scan = () =>
      new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
    const summarize = (result: Awaited<ReturnType<typeof scan>>) =>
      result.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)

    expect(summarize(await scan())).toEqual([])
    await page
      .getByRole('button', { name: /に作業記録を追加/ })
      .first()
      .click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(summarize(await scan())).toEqual([])
  })
})

test.describe('管理職が代理入力する', () => {
  test('担当者を切り替えて代理入力できるが、本人のメモは読めない。本人には代理入力と分かる', async ({
    page,
  }) => {
    await loginAs(page, PERSONAS.manager)
    await page.goto(`/daily-records?view=day&date=${TOMORROW}`)
    // 担当者に紐づいていない管理職は、まず担当者を選ぶ
    await page.getByRole('combobox', { name: '表示する担当者' }).click()
    await page.getByRole('option', { name: 'E2E高橋（担当者）' }).click()
    const column = dayColumn(page, TOMORROW)
    await expect(column).toBeVisible({ timeout: 15000 })

    // 本人のメモ付きの枠: 内容も有無も出ない
    const noted = column.getByRole('button', {
      name: blockName('9:00〜10:00', PROJECT_LABEL),
    })
    await expect(noted.getByLabel('メモあり')).toHaveCount(0)
    await noted.press('Enter')
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('本人のみ閲覧可')).toBeVisible()
    await expect(dialog.getByText('設計レビューの準備')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'キャンセル' }).click()

    // 代理で 11:00〜12:00 を追加
    const click = await pointAt(page, TOMORROW, 11 * 60)
    await page.mouse.click(click.x, click.y)
    await dialog.getByRole('button', { name: PROJECT_LABEL }).click()
    await expect(
      column.getByRole('button', { name: /11:00〜12:00.*代理入力/ }),
    ).toBeVisible()

    // 本人の画面でも代理入力と分かる
    await page.getByRole('button', { name: 'アカウント' }).click()
    await page.getByRole('button', { name: 'ログアウト' }).click()
    await expect(page).toHaveURL(/\/login/, { timeout: 15000 })
    await loginAs(page, PERSONAS.partner)
    await openDay(page, TOMORROW)
    await dayColumn(page, TOMORROW)
      .getByRole('button', { name: /11:00〜12:00.*代理入力/ })
      .press('Enter')
    await expect(
      page.getByRole('dialog').getByText(/代理入力: E2E田中さん/),
    ).toBeVisible()
  })

  test('反証: 代理入力の権限が無い利用者は、他人の作業記録を読み取り専用でしか開けない', async ({
    page,
  }) => {
    await loginAs(page, PERSONAS.viewer)
    await page.goto(
      `/daily-records?view=day&date=${TOMORROW}&memberId=${partnerMemberId}`,
    )
    const column = dayColumn(page, TOMORROW)
    await expect(column).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByText(
        '他の担当者の作業記録は、時間と案件だけを読み取り専用で表示します。',
      ),
    ).toBeVisible()
    await expect(
      page.getByRole('region', { name: '案件のパレット' }),
    ).toHaveCount(0)
    await expect(
      page.getByRole('combobox', { name: '表示する担当者' }),
    ).toHaveCount(0)

    // 空き時間を押しても作成は始まらない
    const click = await pointAt(page, TOMORROW, 18 * 60)
    await page.mouse.click(click.x, click.y)
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // 枠は開けるが、保存・削除はできず、メモは読めない
    await column
      .getByRole('button', { name: blockName('9:00〜10:00', PROJECT_LABEL) })
      .press('Enter')
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('本人のみ閲覧可')).toBeVisible()
    await expect(dialog.getByRole('button', { name: '保存' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '削除' })).toHaveCount(0)
  })
})

test.describe('既存の画面との連携（日次で集計される月の扱い）', () => {
  const UNPLANNED_CODE = 'DR02'
  const UNPLANNED_NAME = '計画外検証案件'
  let unplannedProjectId = ''

  test('準備: 計画の無い案件への実績と、未分類の実績を本人が記録する', async ({
    request,
  }) => {
    const api = await adminApi(request)
    const project = await api.post('/api/projects', {
      code: UNPLANNED_CODE,
      name: UNPLANNED_NAME,
      parentId: null,
      level: 0,
      status: 'active',
      confidence: null,
    })
    unplannedProjectId = project.id
    await api.post('/api/projects', {
      code: `${UNPLANNED_CODE}-01`,
      name: '運用',
      parentId: unplannedProjectId,
      level: 1,
      status: 'not_started',
      confidence: null,
    })

    const login = await request.post(`${API}/api/auth/login`, {
      data: {
        email: PERSONAS.partner.email,
        password: PERSONAS.partner.password,
      },
    })
    const headers = {
      authorization: `Bearer ${(await login.json()).accessToken}`,
    }
    // 昨日 18:00〜19:00 を計画の無い案件へ、19:00〜20:00 を未分類で
    for (const [projectId, startMinute] of [
      [unplannedProjectId, 1080],
      [null, 1140],
    ] as const) {
      const res = await request.post(`${API}/api/dailyRecords`, {
        headers,
        data: {
          memberId: partnerMemberId,
          projectId,
          workDate: YESTERDAY,
          startMinute,
          endMinute: startMinute + 60,
        },
      })
      expect(res.status(), await res.text()).toBe(201)
    }
  })

  test('日・週の表示でも、その月の案件別の実績と未分類の件数を時間軸の上に出す。日記でも同じ数字になる', async ({
    page,
  }) => {
    await loginAs(page, PERSONAS.partner)
    // 記録のある日（昨日）とは別の、同じ月の日を開く。帯が「表示中の日」ではなく「月」の集計であることを確かめる
    const month = YESTERDAY.slice(0, 7)
    const otherDay = YESTERDAY.endsWith('-01') ? `${month}-02` : `${month}-01`
    await openDay(page, otherDay)
    const strip = page.getByRole('region', { name: /の集計$/ })
    await expect(strip.getByRole('status')).toHaveText(
      /未分類 1件（\s*1時間\s*）は月次実績に入りません/,
      { timeout: 15000 },
    )
    await expect(
      strip.getByRole('listitem').filter({ hasText: UNPLANNED_NAME }),
    ).toContainText('1時間')
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual(
      [],
    )

    // 反証: 記録の無い別の月では、未分類の案内を出さない
    await openDay(page, '2031-01-15')
    await expect(
      page.getByRole('region', { name: '2031年1月の集計' }),
    ).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByRole('region', { name: '2031年1月の集計' }).getByRole('status'),
    ).toHaveCount(0)

    await openDay(page, otherDay)
    await page.getByRole('button', { name: '日記で見る' }).click()
    await expect(page).toHaveURL(/view=diary/)
    await expect(
      page.getByText(/未分類の実績が1件（\s*1時間\s*）あります/),
    ).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByRole('row', { name: /未分類（月次実績に入りません）/ }),
    ).toBeVisible()
  })

  test('ダッシュボードに計画外稼働のアラートが出て、案件のアサイン画面へ移れる。WBSには「自動作成」と出る', async ({
    page,
  }) => {
    await loginAs(page, PERSONAS.manager)
    const alert = page.getByRole('link', {
      name: new RegExp(
        `${UNPLANNED_CODE} ${UNPLANNED_NAME}: E2E高橋（担当者）さんの計画外稼働`,
      ),
    })
    await expect(alert).toBeVisible({ timeout: 15000 })
    // 人月と換算時間だけ（金額を出さない）
    // 1時間は 0.01 人月へ丸められ、時間は人月からの逆換算（概算）で出る
    // 1時間は 0.01 人月。小さい値には時間の目安（逆算で粗くなる）を添えない
    await expect(alert).toContainText('0.01人月')
    await expect(alert).not.toContainText('換算')
    await expect(alert).not.toContainText('円')
    await alert.click()
    await expect(page).toHaveURL(
      new RegExp(`/assignment\\?projectId=${unplannedProjectId}`),
    )

    await page.goto(`/wbs?projectId=${unplannedProjectId}`)
    await expect(page.getByText('計画外作業')).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('自動作成')).toBeVisible()
  })

  test('月次実績: 日次で集計される担当者の行は読み取り専用で、締める前に未分類の実績を知らせる', async ({
    page,
  }) => {
    await loginAs(page, PERSONAS.manager)
    await page.goto('/monthly-actuals')
    await page.getByLabel('対象月').fill(YESTERDAY.slice(0, 7))

    // 状態列に「日次記録から集計」と出る
    const managed = page.locator('.ag-row', { hasText: '日次記録から集計' })
    await expect(managed.first()).toBeVisible({ timeout: 15000 })
    // 実績セルをダブルクリックしても編集が始まらない
    await managed.first().locator('.ag-cell[col-id="actual"]').dblclick()
    await expect(page.locator('.ag-cell-inline-editing')).toHaveCount(0)

    // 計画外の実績の追加では、その担当者を選べない
    await page.getByRole('button', { name: '計画外の実績を追加' }).click()
    const addDialog = page.getByRole('dialog')
    await expect(
      addDialog.getByText(
        /日次の作業記録から集計している担当者（1\s*人）は選べません/,
      ),
    ).toBeVisible()
    await page.keyboard.press('Escape')

    // 締めの確認に、未分類の実績（案件を選んでいない1時間）が出る
    await page.getByRole('button', { name: 'この月を締める' }).click()
    const closeDialog = page.getByRole('dialog')
    await expect(
      closeDialog.getByText('案件を選んでいない作業記録があります'),
    ).toBeVisible()
    await expect(
      closeDialog.getByText(/E2E高橋（担当者）: 1件・1\.00時間/),
    ).toBeVisible()
    await closeDialog.getByRole('button', { name: 'キャンセル' }).click()

    // 状態列から、その担当者のその月の内訳（日記）へ移れる。本人のメモは出ない
    await managed
      .first()
      .getByRole('link', { name: /日次記録から集計/ })
      .click()
    await expect(page).toHaveURL(
      new RegExp(
        `/daily-records\\?memberId=${partnerMemberId}&date=${YESTERDAY.slice(0, 7)}-01&view=diary`,
      ),
    )
    await expect(page.getByTestId(`diary-day-${YESTERDAY}`)).toContainText(
      '9:00〜15:00',
      { timeout: 15000 },
    )
    await expect(
      page.getByText('メモは本人だけが読めるため、ここには表示されません。'),
    ).toBeVisible()
    await expect(page.getByText(PAST_NOTE)).toHaveCount(0)
  })

  test('アサイン画面の実績モード: 日次で集計される月のセルは編集できない（計画モードでは編集できる）', async ({
    page,
    request,
  }) => {
    // アサイン画面は、スケジュールのある案件だけ表を出す
    const api = await adminApi(request)
    await api.post('/api/scheduleEntries', {
      projectId,
      phaseKey: 'design',
      startDate: `${YESTERDAY.slice(0, 7)}-01`,
      endDate: TOMORROW,
    })
    await page.setViewportSize({ width: 1800, height: 900 })
    await loginAs(page, PERSONAS.manager)
    await page.goto(`/assignment?projectId=${projectId}`)
    const cell = page
      .locator('.ag-row', { hasText: 'E2E高橋（担当者）' })
      .locator(`.ag-cell[col-id="month_${YESTERDAY.slice(0, 7)}"]`)
    await expect(cell).toBeVisible({ timeout: 15000 })

    await page.getByRole('button', { name: '実績', exact: true }).click()
    await cell.dblclick()
    await expect(page.locator('.ag-cell-inline-editing')).toHaveCount(0)

    await page.getByRole('button', { name: '計画', exact: true }).click()
    await cell.dblclick()
    await expect(page.locator('.ag-cell-inline-editing')).toHaveCount(1)
    await page.keyboard.press('Escape')
  })
})

// 見た目の確認用。E2E_SCREENSHOT_DIR を指定したときだけ、週表示をライト／ダークで保存する
test('画面の記録（スクリーンショット）', async ({ page }) => {
  const dir = process.env.E2E_SCREENSHOT_DIR
  test.skip(!dir, 'E2E_SCREENSHOT_DIR を指定したときだけ実行する')
  await page.setViewportSize({ width: 1440, height: 900 })
  await loginAs(page, PERSONAS.partner)
  await page.goto(`/daily-records?date=${TOMORROW}`)
  await expect(dayColumn(page, TOMORROW)).toBeVisible({ timeout: 15000 })
  await page.screenshot({ path: `${dir}/daily-records-week-light.png` })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.screenshot({ path: `${dir}/daily-records-week-dark.png` })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await page.goto(`/daily-records?view=day&date=${TOMORROW}`)
  await dayColumn(page, TOMORROW)
    .getByRole('button', { name: blockName('9:00〜10:00', PROJECT_LABEL) })
    .press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.screenshot({ path: `${dir}/daily-records-dialog.png` })
  await page.keyboard.press('Escape')
  await page.goto(`/daily-records?view=diary&date=${YESTERDAY}`)
  await expect(page.getByTestId(`diary-day-${YESTERDAY}`)).toBeVisible()
  await page.screenshot({
    path: `${dir}/daily-records-diary.png`,
    fullPage: true,
  })
  await page.goto('/my-work')
  await expect(page.getByRole('link', { name: '今月のまとめ' })).toBeVisible()
  await page.screenshot({ path: `${dir}/my-work.png`, fullPage: true })
})
