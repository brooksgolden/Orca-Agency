import { expect } from '@playwright/test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'

test('pane headers move running terminals and open workspaces on their own', async ({
  orcaPage,
  electronApp
}) => {
  test.setTimeout(180_000)
  await electronApp.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.setBackgroundThrottling(false)
    }
  })
  await waitForSessionReady(orcaPage)
  const ids = await orcaPage.evaluate(async () => {
    const s = window.__store!.getState()
    const worktrees = Object.values(s.worktreesByRepo).find((items) => items.length >= 2)!
    const [left, right] = worktrees.map((w) => w.id)
    const a = s.createTab(left),
      b = s.createTab(right)
    s.setAiVaultTabTitle(a.id, { agent: 'codex', sessionId: a.id, title: 'Main conversation' })
    s.setAiVaultTabTitle(b.id, { agent: 'codex', sessionId: b.id, title: 'Other conversation' })
    const root = s.getActiveTab(left)!.groupId
    const bottom = s.createEmptySplitGroup(left, root, 'down')!
    const c = s.createTab(left, bottom)
    s.setAiVaultTabTitle(c.id, { agent: 'claude', sessionId: c.id, title: 'Review conversation' })
    await s.updateSettings({
      theme: 'dark',
      chatSidebar: { view: 'chats', groupBy: 'status' }
    })
    s.placeWorkspaceAtEdge(right, left, 'right')
    s.setActiveWorktree(left)
    s.setActiveView('terminal')
    return { left, right, root, bottom, a: a.id, b: b.id, c: c.id }
  })
  const header = (id: string) => orcaPage.locator(`[data-tab-group-strip-id="${id}"]`)
  const closePane = (id: string) => header(id).locator('[data-workspace-unsplit-button]')
  await expect(orcaPage.locator('[data-workspace-unsplit-button]:visible')).toHaveCount(3)
  for (const groupId of [ids.root, ids.bottom]) {
    const strip = await header(groupId).boundingBox()
    const close = await closePane(groupId).boundingBox()
    expect(strip!.x + strip!.width - close!.x - close!.width).toBeLessThan(12)
  }
  const ptyFor = (id: string) =>
    orcaPage.evaluate((tabId) => window.__store!.getState().ptyIdsByTabId[tabId] ?? [], id)
  await orcaPage.locator(`[data-tab-id="${ids.c}"]`).click()
  await expect.poll(() => ptyFor(ids.c)).not.toHaveLength(0)
  const originalPty = await ptyFor(ids.c)
  await closePane(ids.bottom).click()
  await expect(header(ids.bottom)).toHaveCount(0)
  await expect(orcaPage.getByText('Stop this agent?', { exact: true })).toHaveCount(0)
  const newOwner = await orcaPage.evaluate((tabId) => {
    const s = window.__store!.getState()
    return Object.entries(s.tabsByWorktree).find(([, tabs]) =>
      tabs.some((tab) => tab.id === tabId)
    )?.[0]
  }, ids.c)
  expect(newOwner).toBeTruthy()
  expect(newOwner).not.toBe(ids.left)
  await expect.poll(() => ptyFor(ids.c)).toEqual(originalPty)

  await orcaPage.locator(`[data-tab-id="${ids.b}"]`).click({ button: 'right' })
  await orcaPage.getByRole('menuitem', { name: 'View in own window' }).click()
  await expect
    .poll(() => orcaPage.evaluate(() => window.__store!.getState().activeWorktreeId))
    .toBe(ids.right)
  await expect(orcaPage.locator('[data-workspace-unsplit-button]:visible')).toHaveCount(1)
})
