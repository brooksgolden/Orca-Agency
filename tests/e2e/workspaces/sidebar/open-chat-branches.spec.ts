// "Open chats as branches" in the real app: each chat is a branch under its own workspace, the
// count holds when the active workspace changes, and pasting into a terminal is no slower with it on.

import type { ElectronApplication, Page } from '@stablyai/playwright-test'
import { expect } from '@playwright/test'
import { test } from '../../desktop/electron-fixtures/orca-app'
import {
  getAllWorktreeIds,
  switchToWorktree,
  waitForActiveWorktree,
  waitForSessionReady
} from '../../desktop/renderer-probes/store'
import { focusActiveTerminalInput, waitForActivePanePtyId } from '../../terminal/input/terminal'
import { getTerminalContent } from '../../terminal/layout/terminal-pane-identity'
import { worktreeRow } from './worktree-row-locators'

const PASTE_ROUNDS = 12
const IMAGE_PASTE_ROUNDS = 5
const CHATS_IN_FIRST = 5
const CHATS_IN_SECOND = 3

/** Matches the card settings of the profile this option was built for: Classic, Compact, grouped by status. */
async function useClassicCompactCards(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const state = window.__store!.getState()
    state.setGroupBy('workspace-status')
    await state.updateSettings({
      experimentalNewWorktreeCardStyle: false,
      experimentalWorktreeCardV2: false,
      compactWorktreeCards: true
    })
  })
}

async function setBranches(page: Page, on: boolean): Promise<void> {
  await page.evaluate(
    (value) => window.__store!.getState().updateSettings({ openChatsAsBranches: value }),
    on
  )
}

async function addChats(page: Page, worktreeId: string, count: number): Promise<void> {
  await page.evaluate(
    ({ worktreeId, count }) => {
      const state = window.__store!.getState()
      for (let i = 0; i < count; i += 1) {
        state.createTab(worktreeId, undefined, undefined, {
          activate: false,
          launchAgent: 'claude'
        })
      }
    },
    { worktreeId, count }
  )
}

/** Status churn like a busy fleet: every chat changes status 10 times a second. */
async function startStatusLoad(page: Page): Promise<void> {
  await page.evaluate(() => {
    const target = window as unknown as { __branchLoad?: number }
    let turn = 0
    target.__branchLoad = window.setInterval(() => {
      turn += 1
      const state = window.__store!.getState()
      for (const tab of Object.values(state.tabsByWorktree).flat()) {
        const leafId = state.terminalLayoutsByTabId[tab.id]?.activeLeafId
        if (tab.launchAgent && leafId) {
          state.setAgentStatus(`${tab.id}:${leafId}`, {
            state: turn % 2 ? 'working' : 'waiting',
            prompt: `Turn ${turn}`,
            agentType: 'claude'
          })
        }
      }
    }, 100)
  })
}

async function stopStatusLoad(page: Page): Promise<void> {
  await page.evaluate(() =>
    window.clearInterval((window as unknown as { __branchLoad?: number }).__branchLoad)
  )
}

/** Milliseconds from the paste shortcut until the shell has echoed the end of the pasted text. */
async function measurePastes(
  app: ElectronApplication,
  page: Page,
  tag: string,
  padding: number
): Promise<number[]> {
  const times: number[] = []
  for (let round = 0; round < PASTE_ROUNDS; round += 1) {
    const end = `${tag}${round}END`
    await app.evaluate(
      ({ clipboard }, text) => clipboard.writeText(text),
      `: ${'x'.repeat(padding)} ${end}`
    )
    await focusActiveTerminalInput(page)
    const started = Date.now()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+Shift+v')
    await expect
      .poll(async () => (await getTerminalContent(page)).replaceAll(/\s/g, '').includes(end), {
        intervals: [10],
        timeout: 30_000
      })
      .toBe(true)
    times.push(Date.now() - started)
    await page.keyboard.press('Control+c')
  }
  return times.toSorted((a, b) => a - b)
}

/** Milliseconds from the paste shortcut until the shell shows the saved image's path. */
async function measureImagePastes(app: ElectronApplication, page: Page): Promise<number[]> {
  await app.evaluate(async ({ clipboard, ClipboardItem, nativeImage }) => {
    const [width, height] = [1600, 1000]
    const pixels = Buffer.alloc(width * height * 4, 255)
    for (let i = 0; i < pixels.length; i += 4) {
      pixels.writeUInt16LE((i * 2654435761) & 0xffff, i)
    }
    const png = nativeImage.createFromBitmap(pixels, { width, height }).toPNG()
    await clipboard.write([
      new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })
    ])
  })
  const seen = new Set<string>()
  const newPath = async (): Promise<string | undefined> => {
    const text = (await getTerminalContent(page)).replaceAll(/\s/g, '')
    const names = [...text.matchAll(/orca-paste-[\w-]+\.png/g)].map(([name]) => name)
    return names.find((name) => !seen.has(name))
  }
  const times: number[] = []
  for (let round = 0; round < IMAGE_PASTE_ROUNDS; round += 1) {
    for (let old = await newPath(); old; old = await newPath()) {
      seen.add(old)
    }
    await focusActiveTerminalInput(page)
    const started = Date.now()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+Shift+v')
    await expect
      .poll(async () => Boolean(await newPath()), { intervals: [10], timeout: 30_000 })
      .toBe(true)
    times.push(Date.now() - started)
    await page.keyboard.press('Control+c')
  }
  return times.toSorted((a, b) => a - b)
}

/** Milliseconds from a sidebar change until the last frame where workspace rows overlap. */
async function measureRowSettle(
  page: Page,
  worktreeIds: string[],
  change: 'on' | 'add-chat'
): Promise<{ overlapMs: number; overlappedFrames: number; slowestFrame: number }> {
  const rows = await Promise.all(worktreeIds.map((id) => worktreeRow(page, id).elementHandle()))
  return page.evaluate(
    async ({ rows, worktreeId, change }) => {
      const state = window.__store!.getState()
      const started = performance.now()
      if (change === 'on') {
        void state.updateSettings({ openChatsAsBranches: true })
      } else {
        state.createTab(worktreeId, undefined, undefined, {
          activate: false,
          launchAgent: 'claude'
        })
      }
      // Why: time only while rows overlap; opening the chat itself takes a while on a busy machine.
      let overlapMs = 0
      let overlapSince: number | null = null
      let overlappedFrames = 0
      let previous = started
      let slowestFrame = 0
      for (let clean = 0; clean < 60 && performance.now() - started < 10_000; clean += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const now = performance.now()
        slowestFrame = Math.max(slowestFrame, Math.round(now - previous))
        previous = now
        overlapMs += overlapSince === null ? 0 : now - overlapSince
        overlapSince = null
        const boxes = rows
          .map((row) => row!.getBoundingClientRect())
          .toSorted((a, b) => a.top - b.top)
        if (boxes.some((box, i) => i > 0 && boxes[i - 1]!.bottom > box.top + 1)) {
          overlapSince = now
          overlappedFrames += 1
          clean = 0
        }
      }
      return { overlapMs: Math.round(overlapMs), overlappedFrames, slowestFrame }
    },
    { rows, worktreeId: worktreeIds[0]!, change }
  )
}

test('shows every open chat under its own workspace, keeps every chat across switches, and pastes as fast as before', async ({
  electronApp,
  orcaPage
}, testInfo) => {
  test.setTimeout(300_000)
  await waitForSessionReady(orcaPage)
  const first = await waitForActiveWorktree(orcaPage)
  const second = (await getAllWorktreeIds(orcaPage)).find((id) => id !== first)!
  expect(second).toBeTruthy()
  await useClassicCompactCards(orcaPage)
  await addChats(orcaPage, first, CHATS_IN_FIRST)
  await addChats(orcaPage, second, CHATS_IN_SECOND)
  await setBranches(orcaPage, false)
  const settle = { on: await measureRowSettle(orcaPage, [second, first], 'on') }
  console.log('row settle', JSON.stringify(settle))

  const branches = (id: string) => worktreeRow(orcaPage, id).locator('[data-open-chat-branch]')
  const expectCounts = async (): Promise<void> => {
    await expect(branches(first)).toHaveCount(CHATS_IN_FIRST)
    await expect(branches(second)).toHaveCount(CHATS_IN_SECOND)
  }
  const shot = async (name: string): Promise<void> => {
    await orcaPage.screenshot({ path: testInfo.outputPath(`${name}.png`) })
  }

  await expectCounts()
  await shot('first-active')
  await switchToWorktree(orcaPage, second)
  await expectCounts()
  await shot('second-active')
  await switchToWorktree(orcaPage, first)
  await expectCounts()

  await waitForActivePanePtyId(orcaPage)
  await startStatusLoad(orcaPage)
  const results: Record<string, number[]> = {}
  for (const [name, padding] of [
    ['short', 20],
    ['long', 3_000]
  ] as const) {
    for (const on of [false, true, false, true]) {
      await setBranches(orcaPage, on)
      const key = `${name}-${on ? 'on' : 'off'}`
      results[key] = [
        ...(results[key] ?? []),
        ...(await measurePastes(electronApp, orcaPage, `${name[0]}${on ? 1 : 0}`, padding))
      ].toSorted((a, b) => a - b)
    }
  }
  for (const on of [false, true, false, true]) {
    await setBranches(orcaPage, on)
    const key = `image-${on ? 'on' : 'off'}`
    results[key] = [
      ...(results[key] ?? []),
      ...(await measureImagePastes(electronApp, orcaPage))
    ].toSorted((a, b) => a - b)
  }
  await shot('under-load')
  await setBranches(orcaPage, false)
  await shot('under-load-off')
  await stopStatusLoad(orcaPage)
  await setBranches(orcaPage, true)
  await expectCounts()
  const added = await measureRowSettle(orcaPage, [second, first], 'add-chat')
  await expect(branches(second)).toHaveCount(CHATS_IN_SECOND + 1)
  console.log('row settle after a new chat', JSON.stringify(added))
  expect(settle.on.overlappedFrames).toBeLessThanOrEqual(1)
  expect(added.overlappedFrames).toBeLessThanOrEqual(1)
  const summary = Object.fromEntries(
    Object.entries(results).map(([key, times]) => [
      key,
      { median: times[times.length >> 1], slowest: times.at(-1) }
    ])
  )
  console.log('paste ms', JSON.stringify(summary))
  await testInfo.attach('paste-ms', {
    body: JSON.stringify(results),
    contentType: 'application/json'
  })
  for (const name of ['short', 'long', 'image']) {
    const on = results[`${name}-on`]!
    const off = results[`${name}-off`]!
    expect(on[on.length >> 1]!).toBeLessThan(off[off.length >> 1]! * 2 + 100)
    expect(on.at(-1)!).toBeLessThan(3_000)
  }
})

/** Vertical gaps or overlaps between neighbouring line segments, and between the last segment and its tick. */
async function measureLine(page: Page, worktreeId: string): Promise<number[]> {
  return worktreeRow(page, worktreeId).evaluate((row) => {
    const segments = [...row.querySelectorAll('[data-open-chat-branch]')].map((branch) =>
      [...branch.querySelectorAll(':scope > span')].map((span) => span.getBoundingClientRect())
    )
    const joins = segments
      .slice(1)
      .map(([line], i) => Math.abs(line!.top - segments[i]![0]!.bottom))
    const [line, tick] = segments.at(-1)!
    return [...joins, Math.abs(line!.bottom - tick!.top)]
  })
}

test('draws one connected line and folds a child workspace into its parent', async ({
  orcaPage
}, testInfo) => {
  test.setTimeout(120_000)
  await waitForSessionReady(orcaPage)
  const parent = await waitForActiveWorktree(orcaPage)
  const child = (await getAllWorktreeIds(orcaPage)).find((id) => id !== parent)!
  await useClassicCompactCards(orcaPage)
  await addChats(orcaPage, parent, 10)
  await addChats(orcaPage, child, 1)
  await setBranches(orcaPage, true)
  const branches = (id: string) => worktreeRow(orcaPage, id).locator('[data-open-chat-branch]')
  const expectConnected = async (id: string): Promise<void> => {
    expect(Math.max(...(await measureLine(orcaPage, id)))).toBeLessThanOrEqual(1)
  }
  await expect(branches(parent)).toHaveCount(10)
  await expect(branches(child)).toHaveCount(1)
  // A workspace whose only chat is its own hides that list; the chat is still in the DOM.
  await expect(branches(child)).toBeHidden()
  await expectConnected(parent)
  await orcaPage.screenshot({ path: testInfo.outputPath('before-fold.png') })

  // The options button is always visible, with no hover needed: it and its ancestors are fully opaque.
  const options = orcaPage.getByRole('button', { name: /Workspace options/ })
  await expect(options).toBeVisible()
  expect(
    await options.evaluate((element) => {
      for (let node: Element | null = element; node; node = node.parentElement) {
        if (getComputedStyle(node).opacity !== '1') {
          return false
        }
      }
      return true
    })
  ).toBe(true)

  await orcaPage.evaluate(
    ({ child, parent }) =>
      window.__store!.getState().updateWorktreeLineage(child, { parentWorktreeId: parent }),
    { child, parent }
  )
  await expect(worktreeRow(orcaPage, child)).toHaveCount(0)
  await expect(branches(parent)).toHaveCount(11)
  await expect(branches(parent).filter({ visible: true })).toHaveCount(11)
  await expectConnected(parent)
  await expect(orcaPage.getByText(/open chats|\b1 child\b|Show \d+ more/)).toHaveCount(0)
  await orcaPage.screenshot({ path: testInfo.outputPath('folded.png') })

  await branches(parent).last().click()
  await expect
    .poll(() => orcaPage.evaluate(() => window.__store!.getState().activeWorktreeId))
    .toBe(child)
  await expect(worktreeRow(orcaPage, parent)).toBeVisible()
  await orcaPage.screenshot({ path: testInfo.outputPath('folded-child-active.png') })

  await setBranches(orcaPage, false)
  await expect(worktreeRow(orcaPage, child)).toHaveCount(1)
})
