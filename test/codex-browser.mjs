import { createRequire } from 'node:module'
import { start } from './fixture.mjs'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)(process.env.NIUMARK_PLAYWRIGHT || "../web/node_modules/playwright-core")
const db = await start(null)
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
  page = await browser.newPage({ viewport: { width: 1320, height: 860 } })
  page.setDefaultTimeout(5600)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).last()
  const text = (name) => page.getByText(name, { exact: true }).last()
  const menu = (name) => page.locator('.n-menu-item-content').filter({ hasText: name }).first().click()
  const modal = page.locator('.n-modal').last()
  const wait = () => page.waitForTimeout(360)
  const switchTo = async (name) => {
    await page.locator('.projects .n-base-selection').click()
    await page.locator('.n-base-select-option').filter({ hasText: name }).last().click()
    await page.locator('.n-layout-header').getByText(name).first().waitFor()
    await wait()
  }
  await page.route('**/v1/codex.ask', async (route) => {
    errors.push('未授权发送')
    await route.abort()
  })
  await page.goto(db.url)
  await text('创建第一个项目').waitFor()
  await button('新建项目').click()
  await page.getByPlaceholder('输入客户或项目名称').fill('测试客户甲')
  await button('创建项目').click()
  await button('新增记忆').waitFor()
  const {
    projects: [{ id: projectId }],
  } = await db.call('workspace.list')
  const { id: other } = await db.call('project.create', { name: '测试客户乙' })
  const owner = (op, p) => db.call(op, { ...p, projectId })
  const h = { title: '客户汇报方案', visibility: 'external' }
  for (const content of ['已完成架构分析', '已完成报价']) await owner('handoff.save', { ...h, content })
  const r = await owner('memory.create', {
    title: '中文用语',
    kind: 'profile',
    content: '默认使用简体中文。',
    layer: 'series',
    visibility: 'external',
  })
  await owner('memory.create', { title: '内部', kind: 'project', content: 'NEVER_TO_CODEX' })
  await page.reload()
  await page.locator('.records .n-list-item').filter({ hasText: '中文用语' }).click()
  await page.getByRole('button', { name: /跨项目共享/ }).click()
  await modal.locator('.n-base-selection').click()
  await page.locator('.n-base-select-option').filter({ hasText: '测试客户乙' }).click()
  await modal.getByText('跨项目共享').first().click()
  await button('保存').click()
  await page.getByRole('button', { name: /跨项目共享.*1/ }).waitFor()
  assert.deepEqual((await owner('memory.inspect', { id: r.id })).targets, [other])
  await switchTo('测试客户乙')
  await menu('接入与共享')
  await text('默认使用简体中文。').waitFor()
  await switchTo('测试客户甲')
  await menu('Codex 任务')
  await button('授权此模型').click()
  await button('确认授权').click()
  await page.locator('main textarea').first().fill('继续客户汇报方案')
  await button('读取并预览').click()
  await text('请选择一份交接').waitFor()
  assert.equal(await page.getByText('使用此交接').count(), 2)
  await button('使用此交接').click()
  await button('确认发送至 ChatGPT').waitFor()
  assert.ok(!(await page.locator('main').innerText()).includes('NEVER_TO_CODEX'))
  await wait()
  await shot('rust-codex')
  const models = (await owner('workspace.list')).codexModels
  await text(models[1]).click()
  await button('授权此模型').waitFor()
  assert.equal(await button('确认发送至 ChatGPT').count(), 0)
  await menu('接入与共享')
  await page.getByPlaceholder(/项目绝对路径/).fill(db.dir.root)
  await button('绑定目录').click()
  await page.locator('textarea').filter({ visible: true }).first().waitFor()
  assert.equal((await owner('project.settings')).roots.length, 1)
  await menu('迁移与备份')
  await button('立即备份').click()
  await button('恢复为新项目').click()
  await page.getByPlaceholder('新项目名称').fill('恢复副本')
  await button('确认').click()
  await page.locator('.n-layout-header').getByText('恢复副本').waitFor()
  await wait()
  const copy = (await owner('workspace.list')).projects.at(-1)
  assert.deepEqual(await db.call('grant.list', { projectId: copy.id }), [])
  await menu('迁移与备份')
  await button('导出加密文件').click()
  await page.getByPlaceholder(/备份口令/).fill('browser-test-passphrase')
  await page.getByPlaceholder('再次输入口令').fill('browser-test-passphrase')
  const event = page.waitForEvent('download')
  await button('确认').click()
  const downloaded = await event,
    file = join(db.dir.root, 'portable.nmk')
  await downloaded.saveAs(file)
  assert.ok(!readFileSync(file).includes('NEVER_TO_CODEX'))
  await wait()
  await page.locator('input[type=file]').first().setInputFiles(file)
  await page.getByPlaceholder('新项目名称').fill('便携副本')
  await page.getByPlaceholder(/备份口令/).fill('browser-test-passphrase')
  await button('确认').click()
  await page.locator('.n-layout-header').getByText('便携副本').waitFor()
  await wait()
  await menu('调用记录')
  await page.getByText('最近 200 次操作').waitFor()
  assert.deepEqual(errors, [])
  console.log('新建项目、跨项目共享、模型切换、任务消歧、目录绑定、加密导出、两种恢复和审计通过')
} catch (e) {
  console.log(errors, (await page?.locator('body').innerText())?.slice(-380))
  await shot('failed2')
  throw e
} finally {
  await browser?.close()
  await db.close()
  db.dir.remove()
}
