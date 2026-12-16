import AxeBuilder from '@axe-core/playwright'
import { test, expect } from './fixtures.js'

test('download checksums stay collapsed and can be copied', async ({ page }) => {
  const checksums = page.locator('.chromium-download__checksums')
  await expect(checksums).toHaveCount(1)
  await page.locator('.chromium-status > details').evaluate(details => { details.open = true })
  await expect(checksums.locator('code').first()).toBeHidden()
  await checksums.locator('summary').click()
  await expect(checksums.locator('code')).toHaveText(['a'.repeat(64), 'b'.repeat(64)])
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async text => { window.copiedChecksum = text } }
    })
  })
  await page.clock.install()
  const checksumSize = await checksums.locator('code').first().evaluate(node => ({
    width: node.getBoundingClientRect().width,
    height: node.getBoundingClientRect().height
  }))
  expect(checksumSize.height).toBeLessThan(40)
  await page.getByRole('button', { name: 'Copy Archive SHA-256' }).click()
  await expect(checksums.getByRole('button', { name: 'Copy Archive SHA-256' })).toHaveText('Done')
  await expect(checksums.getByRole('status')).toHaveText('Archive SHA-256 copied.')
  expect(await checksums.locator('code').first().evaluate(node => ({
    width: node.getBoundingClientRect().width,
    height: node.getBoundingClientRect().height
  }))).toEqual(checksumSize)
  expect(await page.evaluate(() => window.copiedChecksum)).toBe('a'.repeat(64))
  await page.clock.fastForward(2500)
  await expect(checksums.getByRole('button', { name: 'Copy Archive SHA-256' })).toHaveText('Copy')
  await expect(checksums.getByRole('status')).toBeEmpty()
})

test('checksum details identify downloads without a digest and announce copy errors', async ({ page }) => {
  await page.evaluate(async () => {
    const versions = structuredClone(window.popupFixture.store.versions)
    delete versions.win64[0].links[1].sha256
    await window.popupFixture.set({ versions })
  })
  await page.locator('.chromium-status > details').evaluate(details => { details.open = true })
  const checksums = page.locator('.chromium-download__checksums')
  await checksums.locator('summary').click()
  await expect(checksums.locator('.chromium-download__checksum').last()).toContainText('Installer SHA-256')
  await expect(checksums.locator('.chromium-download__checksum').last()).toContainText('Not available')
  await expect(checksums.getByRole('button', { name: 'Copy Installer SHA-256' })).toHaveCount(0)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => { throw new Error('Permission denied') } }
    })
  })
  await page.getByRole('button', { name: 'Copy Archive SHA-256' }).click()
  await expect(checksums.getByRole('status')).toContainText('Could not copy Archive SHA-256')
  await expect(checksums.getByRole('button', { name: 'Copy Archive SHA-256' })).toHaveText('Retry')
})

for (const palette of ['blue', 'teal']) {
  for (const theme of ['light', 'dark']) {
    test(`${palette}/${theme}: readable controls, distinct picker states and no overflow`, async ({ page }, testInfo) => {
      await page.evaluate(() => { for (const details of document.querySelectorAll('details')) details.open = true })
      await page.getByRole('combobox', { name: 'Interface color', exact: true }).selectOption(palette)
      await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption(theme)
      await expect(page.locator('html')).toHaveAttribute('data-accent', palette)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await expect(page.locator('.chromium-download__checksum code')).toHaveText(['a'.repeat(64), 'b'.repeat(64)])
      const downloads = await page.locator('a[href="https://example.com/build.zip"], a[href="https://example.com/setup.exe"]').evaluateAll(
        links => links.map(link => link.getBoundingClientRect().top)
      )
      expect(downloads).toHaveLength(2)
      expect(Math.abs(downloads[0] - downloads[1])).toBeLessThan(1)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
      const overflow = await page.locator('section').evaluateAll(nodes => nodes.some(node => node.scrollWidth > node.clientWidth + 1))
      expect(overflow).toBe(false)
      const select = page.getByRole('combobox', { name: 'Theme', exact: true })
      await select.click()
      const target = page.getByRole('option', { name: theme === 'light' ? 'Dark' : 'Light', exact: true })
      await target.hover()
      const selected = await select.locator('option:checked').evaluate(node => getComputedStyle(node).backgroundColor)
      const hovered = await target.evaluate(node => getComputedStyle(node).backgroundColor)
      expect(selected).not.toBe(hovered)
      await testInfo.attach('picker', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
      await page.keyboard.press('Escape')
    })
  }
}

test('palette persists across reopening and follows browser light/dark changes', async ({ page }) => {
  await page.getByText('Settings', { exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Interface color', exact: true })).toHaveValue('blue')
  await page.getByRole('combobox', { name: 'Interface color', exact: true }).selectOption('teal')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'teal')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'browser')
  const backgrounds = []
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    backgrounds.push(await page.locator('body').evaluate(node => getComputedStyle(node).backgroundColor))
    expect(await page.evaluate(() => popupFixture.store.accentPalette)).toBe('teal')
  }
  expect(backgrounds[0]).not.toBe(backgrounds[1])
})

test('palette picker supports keyboard navigation and retains its selection', async ({ page }) => {
  await page.getByText('Settings', { exact: true }).click()
  const palette = page.getByRole('combobox', { name: 'Interface color', exact: true })
  await palette.focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(palette).toHaveValue('teal')
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'teal')
})

test('external update links appear only while external tracking is enabled', async ({ page }) => {
  await page.getByText('Settings', { exact: true }).click()
  const externalTracking = page.getByRole('checkbox', { name: 'Track updates from external sources' })
  await expect(externalTracking).not.toBeChecked()
  await expect(externalTracking).toHaveAccessibleDescription(/A permitted server name may resolve to a private network address/)

  const codebase = 'https://example.com/extension.crx'
  await page.evaluate(async codebase => {
    await popupFixture.set({
      extensionsInfo: [{
        id: 'a'.repeat(32), version: '2.0.0', status: 'ok', codebase,
        updateUrl: 'https://example.com/updates'
      }]
    })
  }, codebase)
  const card = page.locator('details').filter({ has: page.getByText('1 Extensions', { exact: true }) })
  await card.getByText('1 Extensions', { exact: true }).click()
  const updateLink = card.getByRole('link', { name: 'v2.0.0', exact: true })
  await expect(updateLink).toHaveCount(0)

  await externalTracking.check()
  await expect(page.getByRole('button', { name: 'Allow access' })).toBeVisible()
  await page.getByRole('button', { name: 'Allow access' }).click()
  await expect(page.getByRole('button', { name: 'Revoke access' })).toBeVisible()
  await expect(updateLink).toBeVisible()
  await expect(updateLink).toHaveAttribute('href', codebase)

  await externalTracking.uncheck()
  await expect(updateLink).toHaveCount(0)
  expect(await page.evaluate(() => popupFixture.store.extensionsInfo.length)).toBe(1)
  await externalTracking.check()
  await expect(updateLink).toBeVisible()
  await page.getByRole('button', { name: 'Revoke access' }).click()
  await expect(updateLink).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Allow access' })).toBeVisible()
  expect(await page.evaluate(() => popupFixture.store.approvedExternalOrigins)).toEqual([])
})

test('external settings appear only when their parent tracking is active', async ({ page }) => {
  await page.getByText('Settings', { exact: true }).click()
  const extensions = page.getByRole('checkbox', { name: 'Track extension updates' })
  const external = page.getByRole('checkbox', { name: 'Track updates from external sources' })
  const insecure = page.getByRole('checkbox', { name: 'Allow insecure HTTP sources' })

  await expect(external).toBeVisible()
  await expect(insecure).toHaveCount(0)
  await external.check()
  await expect(insecure).toBeVisible()
  await expect(insecure).toHaveAccessibleDescription(/HTTP update sources will be removed/)
  await expect(page.getByRole('button', { name: 'Allow access' })).toBeVisible()
  await insecure.check()
  await external.uncheck()
  await expect(insecure).toHaveCount(0)
  await external.check()
  await expect(insecure).toBeChecked()
  await extensions.uncheck()
  await expect(external).toHaveCount(0)
  await expect(insecure).toHaveCount(0)
  await extensions.check()
  await expect(external).toBeChecked()
  await expect(insecure).toBeChecked()
})

test('extension-controlled homepage URLs cannot become script links', async ({ page }) => {
  await expect(page.locator('.extension-row__name')).toHaveCount(1)
  expect(await page.locator('.extension-row__name').evaluate(node => node.tagName)).toBe('SPAN')
})

test('snapshot notice survives acknowledgment only until the popup reopens', async ({ page }) => {
  await page.getByText('Settings', { exact: true }).click()
  await page.getByRole('checkbox', { name: 'Notify about new snapshot revisions' }).check()
  await expect.poll(() => page.evaluate(() => popupFixture.store.snapshotRevisionsSeen?.snapshot)).toBe('100')
  await page.evaluate(async () => {
    const versions = structuredClone(popupFixture.store.versions)
    versions.win64[0].revision = '101'
    await popupFixture.set({ versions })
  })
  await expect(page.locator('.revision-update-label')).toHaveText('New')
  await expect.poll(() => page.evaluate(() => popupFixture.store.snapshotRevisionsSeen.snapshot)).toBe('101')
  await expect(page.locator('.revision-update-label')).toHaveCount(1)
  await page.reload()
  await expect(page.locator('.revision-update-label')).toHaveCount(0)
})

test('failed manual check keeps cached updates and wraps long errors; later success clears it', async ({ page }) => {
  await page.evaluate(async () => {
    const versions = structuredClone(popupFixture.store.versions)
    versions.win64[0].version = '999.0.0.0'
    await popupFixture.set({ versions })
  })
  const check = page.getByRole('button', { name: 'Check now for updates', exact: true })
  await check.click()
  await expect(page.getByRole('button', { name: 'Checking… for updates', exact: true })).toBeDisabled()
  await page.evaluate(() => popupFixture.completeCheck('Chromatic Feed timed out after 15000 ms: ' + 'verylongnetworkerror'.repeat(30)))
  await expect(check).toBeEnabled()
  await expect(page.locator('.chromium-status__history .error-text')).toContainText('timed out')
  await expect(page.locator('.chromium-status code.badge')).toHaveText('v999.0.0.0')
  expect(await page.locator('section').evaluateAll(nodes => nodes.some(node => node.scrollWidth > node.clientWidth + 1))).toBe(false)
  await check.click()
  await page.evaluate(() => popupFixture.completeCheck())
  await expect(check).toBeEnabled()
  await expect(page.locator('.chromium-status__history .error-text')).toHaveCount(0)
})

test('missing build selection keeps status and manual check available', async ({ page }) => {
  await page.evaluate(() => popupFixture.set({ tag: null }))
  await expect(page.getByText('Choose a Chromium build in Settings to track updates.', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Check now for updates', exact: true })).toBeVisible()
  await expect(page.getByRole('combobox', { name: /^Tag\b/ })).toBeVisible()
})
