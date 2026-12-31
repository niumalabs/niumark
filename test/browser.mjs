import { createRequire } from 'node:module'
import { start } from './fixture.mjs'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)(process.env.NIUMARK_PLAYWRIGHT || "../web/node_modules/playwright-core")
const db = await start(null, undefined, 'demo')
const errors = []
let browser, page
const shots = process.env.NIUMARK_SHOTS
const shot = async (name) => {
  if (shots) await page.screenshot({ path: shots + '/' + name + '.png' })
}
try {
  browser = await chromium.launch({
    executablePath:
      process.env.NIUMARK_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--disable-background-networking'],
  })
  page = await browser.newPage({ viewport: { width: 1360, height: 860 } })
  page.setDefaultTimeout(5500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).last()
  const text = (name) => page.getByText(name, { exact: true }).last()
  const menu = (name) => page.locator('.n-menu-item-content').filter({ hasText: name }).first().click()
  const modal = page.locator('.n-modal').last()
  const wait = () => page.waitForTimeout(350)
  await page.goto(db.url)
  await text('客户汇报方案与呈现原则').waitFor()
  await wait()
  await shot('rust-library')
  await menu('会话交接')
  await button('续写交接').click()
  await modal.locator('textarea').first().fill('验收复测，报告代号 NM-1159')
  await button('保存').click()
  await page.getByText('验收复测，报告代号 NM-1159').first().waitFor()
  await wait()
  await menu('待确认')
  await button('提炼候选').click()
  await modal.locator('textarea').first().fill('决定：下一步安排测试。')
  await button('提炼').click()
  await button('确认长期保存').click()
  await page.getByText('决定：下一步安排测试。').first().waitFor()
  await wait()
  await menu('Codex 任务')
  await page.locator('main .n-base-selection').first().click()
  await page.locator('.n-base-select-option').first().click()
  await page.locator('main textarea').first().fill('继续客户汇报方案')
  await button('读取并预览').click()
  await page
    .getByText(/本轮授权记忆/)
    .first()
    .waitFor()
  await wait()
  await shot('rust-preview')
  assert.ok((await page.locator('main').innerText()).includes('NM-1159'))
  await menu('接入与共享')
  await text('自动提炼候选').waitFor()
  await page.locator('.n-switch').click()
  await page.locator('.n-switch--active').waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await wait()
  await shot('rust-narrow')
  await button('展开导航').click()
  await menu('记忆库')
  await page.locator('.records .n-list-item').first().click()
  await button('编辑').waitFor()
  await wait()
  await shot('rust-detail')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log('桌面和窄屏管理、续写交接、候选、首轮预览、自动提炼开关通过')
} catch (e) {
  console.log(errors, (await page?.locator('body').innerText())?.slice(-550))
  await shot('failed')
  throw e
} finally {
  await browser?.close()
  await db.close()
  db.dir.remove()
}
