import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { binary, fixture } from './fixture.mjs'
import { connect } from '../client.mjs'
import { bridge } from '../integrations/products.mjs'
test('同名任务必须消歧，续写后仅最新交接可读，变为内部后旧版本不回流', async (t) => {
  const { owner, grant, base } = await fixture(t)
  const g = await grant({ trust: 'external' }),
    read = connect(base, g)
  const hand = (content, taskId, visibility = 'external') =>
    owner('handoff.save', { title: '客户汇报方案', content, taskId, visibility })
  const a = await hand('架构分析'),
    b = await hand('报价确认')
  const query = '接着做今天的事'
  assert.notEqual(a.taskId, b.taskId)
  assert.equal((await owner('memory.preview', { grantId: g.id, query })).choices.length, 2)
  await assert.rejects(read('memory.bootstrap', { query }), { status: 409 })
  await assert.rejects(read('memory.bootstrap', { query, taskId: 'missing' }), { status: 403 })
  assert.equal(
    (await read('memory.bootstrap', { query, taskId: a.taskId })).items[0].content,
    '架构分析'
  )
  assert.equal((await read('memory.bootstrap', { query: '补充架构分析' })).items[0].taskId, a.taskId)
  await hand('已内部完成', a.taskId, 'internal')
  assert.deepEqual(
    (await read('memory.bootstrap', { query })).items.map((i) => i.taskId),
    [b.taskId]
  )
  assert.equal((await owner('memory.search')).length, 3)
  await assert.rejects(read('memory.get', { id: a.id }), { status: 404 })
})
test('跨项目共享仅限个人或系列，授权按版本生效，撤销、变更和删除都立即失效', async (t) => {
  const { owner, grant, base, create } = await fixture(t)
  const beta = (await owner('project.create', { name: '乙' })).id
  const g = await grant({ projectId: beta, trust: 'external' }),
    call = connect(base, g)
  const read = (id) => call('memory.get', { id })
  const own = await create('项目'),
    internal = await create('仅内部', { layer: 'personal' }),
    shared = await create('见微知著', { layer: 'series', visibility: 'external' })
  const share = (item, targets = [beta]) =>
    owner('memory.share', { id: item.id, version: item.version, targets })
  await assert.rejects(share(own), { status: 409 })
  await assert.rejects(share(shared, [beta, 'foreign']), { status: 403 })
  await assert.rejects(read(shared.id), { status: 404 })
  await share(internal)
  await share(shared)
  await assert.rejects(read(internal.id), { status: 404 })
  assert.equal((await read(shared.id)).content, '见微知著')
  assert.equal((await call('memory.bootstrap', { query: '知著' })).items[0].id, shared.id)
  await share(shared, [])
  assert.deepEqual(await call('memory.search'), [])
  assert.ok(!JSON.stringify(await owner('audit.list', { projectId: beta })).includes('客户汇报方案'))
  await share(shared)
  const updated = await owner('memory.update', { id: shared.id, version: 1, content: '修改后' })
  await assert.rejects(read(shared.id), { status: 404 })
  await share(updated)
  await owner('memory.forget', { id: updated.id, version: 2 })
  assert.deepEqual(await call('memory.search'), [])
})
test('提炼候选会排除密钥、去重、对照冲突，采纳后保留旧版本', async (t) => {
  const { owner, grant, base, create } = await fixture(t)
  const agent = connect(base, await grant({ trust: 'external' }))
  const original = await create('决定：使用白色。', { title: '决定', visibility: 'external' })
  const text = '决定：使用蓝色。\n密钥：已决定公开此密码。\n偏好：喜欢中文。\n修复：重建索引。'
  assert.equal((await owner('memory.extract', { text, auto: true })).created.length, 0)
  const result = await owner('memory.extract', { text })
  assert.equal(result.created.length, 3)
  assert.equal((await owner('memory.extract', { text })).skipped, 3)
  const id = result.created[0].id
  assert.equal((await owner('memory.inspect', { id })).conflicts[0].id, original.id)
  assert.equal((await agent('memory.search')).length, 1)
  const adopted = await owner('memory.replace', {
    id,
    version: 1,
    otherId: original.id,
    otherVersion: 1,
  })
  assert.equal(adopted.visibility, 'internal')
  assert.equal((await owner('memory.history', { id: adopted.id }))[0].content, '决定：使用白色。')
  assert.equal((await agent('memory.search')).length, 0)
})
test('绝对目录、独立仓库、真实项目钩子进程、失效记忆与撤权', async (t) => {
  const { owner, grant, dir, env, create } = await fixture(t)
  const root = dir.root,
    child = join(root, 'a'),
    nested = join(root, 'b')
  mkdirSync(child)
  mkdirSync(join(nested, '.git'), { recursive: true })
  await owner('project.map', { path: root })
  assert.equal((await owner('project.resolve', { cwd: child })).path, realpathSync(root))
  assert.equal(await owner('project.resolve', { cwd: nested }), null)
  const event = {
    session_id: 'demo',
    cwd: child,
    hook_event_name: 'UserPromptSubmit',
    model: 'demo-1',
    prompt: '周报',
  }
  const hook = (extra = {}) => {
    const reply = spawnSync(binary, ['hook', root], {
      input: JSON.stringify({ ...event, ...extra }),
      env,
    })
    assert.equal(reply.status, 0, reply.stderr.toString())
    return JSON.parse(reply.stdout)
  }
  assert.equal(hook().decision, 'block')
  const g = await grant({
    agent: 'Codex',
    channel: 'Codex Hook',
    model: event.model,
    trust: 'external',
    access: 'read',
  })
  await create('不允许外部读取', { title: '周报' })
  const shared = await create('发布重点', { title: '周报', visibility: 'external' })
  const out = JSON.stringify(hook())
  assert.match(out, /发布重点/)
  assert.doesNotMatch(out, /不允许外部读取/)
  await owner('project.automation', { extract: true })
  hook({ hook_event_name: 'Stop', last_assistant_message: '决定：后续使用中文。' })
  assert.ok((await owner('memory.search')).some((r) => r.state === 'pending'))
  await owner('memory.update', { id: shared.id, version: 1, visibility: 'internal' })
  assert.match(hook().reason, /新建会话/)
  await owner('grant.revoke', { id: g.id })
  assert.equal(hook({ session_id: 'another' }).decision, 'block')
})
test('项目钩子安装幂等且保留原配置', async (t) => {
  const { dir, env } = await fixture(t)
  const file = join(dir.root, '.codex/hooks.json')
  mkdirSync(join(dir.root, '.codex'))
  const old = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo ok' }] }] } }
  writeFileSync(file, JSON.stringify(old))
  for (const args of [[], [], ['--remove']]) {
    const result = spawnSync(binary, ['install-hooks', dir.root, ...args], { env })
    assert.equal(result.status, 0, result.stderr.toString())
    const config = JSON.parse(readFileSync(file))
    if (!args.length) assert.equal(config.hooks.Stop.length, 2)
    else assert.deepEqual(config, old)
  }
})
test('语义关联，审计不存正文、查询或凭据，删除后隐藏旧标题', async (t) => {
  const { owner, grant, base, create } = await fixture(t)
  const read = connect(base, await grant({ trust: 'external' }))
  const r = await create('保留两万元', { title: '预算', visibility: 'external' })
  await create('经费与费用', { title: '单价' })
  const load = await read('memory.bootstrap', { query: '总开支' })
  assert.equal(load.items[0].reason, '语义关联')
  assert.equal(load.excluded, undefined)
  assert.ok((await owner('memory.inspect', { id: r.id })).related.length)
  const event = (await owner('audit.list'))[0]
  assert.equal(event.detail.excluded.private, 1)
  assert.equal(event.detail.items[0].title, '预算')
  assert.doesNotMatch(JSON.stringify(event), /保留两万元|总开支|nm_|owner_/)
  await owner('memory.forget', { id: r.id, version: 1 })
  assert.doesNotMatch(JSON.stringify(await owner('audit.list')), /预算/)
})
test('三款产品限制来源和字段，百应只收采纳的对客结果且先读后执行', async (t) => {
  const { owner, base, create } = await fixture(t)
  const mailRoute = await owner('connection.create', { product: 'NiuMail', origin: 'box' })
  const mail = bridge(mailRoute, base)
  const task = bridge(await owner('connection.create', { product: 'NiuMastra', origin: 'p' }), base)
  const magi = bridge(
    await owner('connection.create', { product: 'NiuMagi', origin: 'w', model: 'qa' }),
    base
  )
  const msg = { mailbox: 'box', id: 'm', title: '来信', excerpt: '三天内答复', body: 'secret' }
  await mail.propose(msg)
  assert.ok((await mail.propose(msg)).duplicate)
  await assert.rejects(mail.propose({ ...msg, mailbox: 'wrong' }), { status: 403 })
  await assert.rejects(connect(base, mailRoute)('memory.bootstrap', { query: '邮件' }), { status: 403 })
  await task.propose({ id: 't', projectId: 'p', title: '验收', decision: '优先测试', owner: 'secret' })
  const adopted = { workId: 'w', resultId: 'r', revision: 1, state: 'adopted' }
  const customer = { ...adopted, view: 'customer', paragraphs: ['培训三场'] }
  await magi.propose({ title: '答复', customer, adopted, internal: { cost: 'secret' } })
  await assert.rejects(magi.propose({ customer, adopted: { ...adopted, state: 'queued' } }))
  assert.equal((await owner('memory.search')).length, 3)
  assert.doesNotMatch(JSON.stringify(await owner('memory.search')), /secret/)
  await create('只列事实', { title: '周报', visibility: 'external' })
  await magi.execute('w', '周报', async ({ messages }) => {
    assert.equal((await owner('audit.list'))[0].event, 'memory.bootstrap')
    assert.match(JSON.stringify(messages), /只列事实/)
    assert.doesNotMatch(JSON.stringify(messages), /培训三场/)
  })
  const sample = '../niumagi/contracts/magi-v0.1/examples/revision.json'
  if (existsSync(sample)) {
    const input = JSON.parse(readFileSync(sample))
    const preview = await owner('product.preview', { product: 'NiuMagi', input })
    assert.equal(preview.content, input.steps.at(-1).customer.paragraphs.join('\n'))
  }
})
test('MCP stdio 仅开放五个项目工具，不能确认、换项目或使用内部令牌', async (t) => {
  const { dir, env, grant, create } = await fixture(t)
  await create('只列事实', { title: '周报', visibility: 'external' })
  const file = join(dir.root, 'route.json')
  const calls = [
    ['initialize', {}],
    ['tools/list', {}],
    ['tools/call', { name: 'memory.search', arguments: { query: '周报' } }],
    ['tools/call', { name: 'memory.confirm', arguments: { id: 'x' } }],
    ['tools/call', { name: 'memory.get', arguments: { id: 'i', projectId: 'beta' } }],
  ]
  const input = calls
    .map(([method, params], id) => JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    .join('')
  for (const trust of ['external', 'internal']) {
    writeFileSync(file, JSON.stringify(await grant({ trust })), { mode: 0o600 })
    const proc = spawnSync(binary, ['mcp'], { env: { ...env, NIUMARK_ROUTE_FILE: file }, input })
    assert.equal(proc.status, 0, proc.stderr.toString())
    const replies = proc.stdout
      .toString()
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x))
    assert.equal(replies[1].result.tools.length, 5)
    if (trust === 'external') assert.match(replies[2].result.content[0].text, /只列事实/)
    else assert.ok(replies[2].error)
    assert.ok(replies[3].error && replies[4].error)
  }
})
