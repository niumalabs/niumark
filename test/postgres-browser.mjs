// Child of the disposable PostgreSQL test only. No external inference.
import { chromium } from '../web/node_modules/playwright/index.mjs'
import { runWithMemory } from '../client.mjs'
import assert from 'node:assert/strict'

const { base, owner, projectId, channel } = JSON.parse(process.env.NML_BROWSER_FIXTURE)
delete process.env.NML_BROWSER_FIXTURE
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(5500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto(base + '/review/')
  await page.getByLabel('管理会话凭据').fill(owner)
  await button('进入工作区').click()
  await page.getByText('PostgreSQL 工作区').waitFor()
  await page.getByRole('searchbox').fill('结论先行')
  await button('搜索').click()
  await page.getByRole('article').getByText('结论先行').waitFor()
  assert.equal(await page.getByText('不允许外发').count(), 0)
  await button('新增记忆').click()
  await page.getByRole('textbox', { name: '标题', exact: true }).fill('新项目验收')
  await page.getByRole('textbox', { name: '正文', exact: true }).fill('新接口写入')
  await button('保存记忆').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.getByRole('searchbox').fill('新接口写入')
  await button('搜索').click()
  await page.getByRole('article').getByText('新接口写入').waitFor()
  const prompt = '继续昨天的客户汇报方案。'
  const route = {
    projectId,
    secret: channel,
    agent: 'Codex',
    channel: '外部',
    model: 'A',
    invoke: async ({ messages }) => JSON.parse(messages[1].content).memory,
  }
  const items = await runWithMemory(base, [route], prompt)
  assert.deepEqual(
    items.map((item) => item.content),
    ['结论先行']
  )
  await assert.rejects(runWithMemory(base, [{ ...route, model: 'B' }], prompt), { status: 403 })
  await button('渠道授权').click()
  await page.getByText('Codex · A').waitFor()
  assert.equal(await page.evaluate(() => sessionStorage.length + localStorage.length), 0)
  if (process.env.NML_CHECK_PORTABILITY === '1') await roundTrip()
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}

// Only exchange project archives between two disposable stores. Credentials stay local.
async function roundTrip() {
  const { start } = await import('./fixture.mjs')
  const { randomUUID } = await import('node:crypto')
  const local = await start(null)
  const pg = async (op, body) => {
    const response = await fetch(base + '/v1/' + op, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    assert.equal(response.status, 200, op)
    return response.json()
  }
  try {
    const original = await local.call('project.create', { name: '临时设备' })
    const src = { projectId: original.id }
    const record = await local.call('memory.create', {
      ...src,
      kind: 'profile',
      title: '表达偏好',
      content: '短句',
    })
    await local.call('memory.update', { ...src, id: record.id, version: 1, content: '简明扼要' })
    await local.call('handoff.save', { ...src, title: '汇报', content: '下一步核对恢复' })
    await local.call('grant.create', {
      ...src,
      agent: '客户端',
      channel: '内部',
      model: 'A',
      trust: 'internal',
    })
    const password = randomUUID()
    const portable = await local.call('backup.export', { ...src, password })
    const remote = await pg('backup.import', { name: '来自本机', data: portable.data, password })
    const dest = { projectId: remote.id }
    assert.deepEqual(await pg('grant.list', dest), [])
    const [item] = await pg('memory.search', { ...dest, kind: 'profile' })
    assert.equal(item.version, 2)
    assert.equal(item.content, '简明扼要')
    await pg('memory.update', { ...dest, id: item.id, version: 2, content: '先列结论' })
    const sealed = await pg('backup.export', { ...dest, password })
    const restored = await local.call('backup.import', { name: '来自服务', password, data: sealed.data })
    const scope = { projectId: restored.id }
    const [profile] = await local.call('memory.search', { ...scope, kind: 'profile' })
    const history = await local.call('memory.history', { ...scope, id: profile.id })
    assert.deepEqual(
      history.map((h) => h.content),
      ['短句', '简明扼要', '先列结论']
    )
    assert.equal(
      (await local.call('memory.search', { ...scope, kind: 'handoff' }))[0].content,
      '下一步核对恢复'
    )
    assert.deepEqual(await local.call('grant.list', scope), [])
  } finally {
    await local.close()
    local.dir.remove()
  }
}
