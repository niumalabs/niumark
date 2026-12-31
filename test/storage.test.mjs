import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, cpSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { fixture, start, binary, privateRoot } from './fixture.mjs'
import { connect } from '../client.mjs'

test('合并采用严格可见范围和有效期，保留只读来源', async (t) => {
  const { create, owner, base, grant } = await fixture(t)
  const a = await create('原文', { visibility: 'external' })
  const expiresAt = new Date(Date.now() + 60000).toISOString()
  const b = await create('内部数据', { expiresAt })
  const out = await owner('memory.merge', { id: a.id, version: 1, otherId: b.id, otherVersion: 1 })
  assert.equal(out.visibility, 'internal')
  assert.equal(out.expiresAt, expiresAt)
  assert.equal((await owner('memory.get', { id: b.id })).state, 'superseded')
  assert.deepEqual(await connect(base, await grant({ trust: 'external' }))('memory.search'), [])
  const rows = await connect(base, await grant())('memory.search')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].content, '原文\n\n内部数据')
  assert.ok(!Object.hasOwn(rows[0], 'source'))
})
test('多段 Markdown、旧版标题、普通笔记与无效输入原子回滚', async (t) => {
  const { owner, create } = await fixture(t)
  const body = '第一段\n\n## 子标题\n> 引用\n\n最后一行'
  await create(body, { kind: 'experience', visibility: 'external' })
  await create('简体中文', { kind: 'profile' })
  await owner('memory.propose', { title: '候选', kind: 'project', content: '不应导出' })
  await owner('handoff.save', { title: '会话', content: '不应导出' })
  const { markdown } = await owner('project.export', { format: 'markdown' })
  assert.ok(markdown.startsWith('# NiuMark\n') && !markdown.includes('不应导出'))
  for (const brand of ['niuMark', 'NiuMark']) {
    const projectId = (await owner('project.create', { name: brand })).id
    assert.equal(
      (await owner('memory.import', { projectId, markdown: markdown.replace('NiuMark', brand) })).count,
      2
    )
    const rows = await owner('memory.search', { projectId })
    assert.ok(rows.every((r) => r.state === 'pending' && r.visibility === 'internal'))
    assert.equal(rows.find((r) => r.kind === 'experience').content, body)
  }
  await owner('memory.import', { markdown: '# 会议纪要\n下次讨论验收方案' })
  assert.equal((await owner('memory.search', { query: '验收方案' }))[0].title, '会议纪要')
  await assert.rejects(
    owner('memory.import', { markdown: markdown + '\n## 错误\n类型：个人画像\n有效期：未知\n\n> 正文' }),
    { status: 400 }
  )
  assert.equal((await owner('memory.search')).length, 5)
})
test('JSON 恢复保留历史，不含密钥、原项目或授权，损坏记录不创建项目', async (t) => {
  const { owner, create, projectId, grant } = await fixture(t)
  const row = await create('版本一')
  await grant()
  await owner('memory.update', { id: row.id, version: 1, content: '版本二' })
  await owner('handoff.save', { title: '方案', content: '行动' })
  const backup = await owner('project.export', { format: 'json' })
  for (const v of ['keyHash', 'nm_', projectId, row.id]) assert.ok(!JSON.stringify(backup).includes(v))
  const copy = await owner('project.restore', { name: '副本', backup })
  assert.deepEqual(await owner('grant.list', { projectId: copy.id }), [])
  assert.deepEqual(
    (await owner('project.export', { projectId: copy.id, format: 'json' })).records,
    backup.records
  )
  backup.records.push([{ kind: 'bad' }])
  await assert.rejects(owner('project.restore', { name: '损坏', backup }), { status: 400 })
  assert.equal((await owner('workspace.list')).projects.length, 2)
})
test('密文落盘、错误密钥、重启检查、授权撤销与会话期限', async (t) => {
  const dir = privateRoot()
  t.after(dir.remove)
  let db = await start(null, dir)
  const key = db.key
  const projectId = (await db.call('project.create', { name: '测试' })).id
  const identity = { projectId, agent: 'A', model: 'M', channel: 'C' }
  const g = await db.call('grant.create', { ...identity, trust: 'internal' })
  const marker = 'SYNTHETIC-NO-PLAINTEXT'
  await db.call('memory.create', { kind: 'project', title: '演示', content: marker, projectId })
  await db.close()
  for (const file of ['niumark.sqlite', 'niumark.sqlite-wal']) {
    if (existsSync(join(dir.root, file))) assert.ok(!readFileSync(join(dir.root, file)).includes(marker))
  }
  const bad = spawnSync(binary, ['serve'], {
    env: { ...dir.env, NIUMARK_PASSPHRASE: 'incorrect-test-password' },
    timeout: 4000,
  })
  assert.equal(bad.status, 1)
  assert.match(bad.stderr.toString(), /加密/)
  db = await start(null, dir)
  try {
    await assert.rejects(db.call('workspace.list', {}, key), { status: 401 })
    assert.equal((await db.call('memory.bootstrap', identity, g.secret)).items[0].content, marker)
    const info = await db.call('project.settings', { projectId })
    assert.equal(info.files.length, 1)
    assert.ok(!readFileSync(join(dir.root, 'backups', info.files[0])).includes(marker))
    await db.call('grant.revoke', { projectId, id: g.id })
  } finally {
    await db.close()
  }
  const final = await start(null, dir)
  try {
    await assert.rejects(final.call('memory.bootstrap', identity, g.secret), { status: 401 })
  } finally {
    await final.close()
  }
})
test('加密备份回读、篡改、错误口令和空工作区导入', async (t) => {
  const { owner, create, grant } = await fixture(t)
  const password = 'temporary-passphrase'
  await create('数据')
  await grant()
  const { file } = await owner('backup.create')
  const restored = await owner('backup.restore', { file, name: '独立恢复' })
  assert.deepEqual(await owner('grant.list', { projectId: restored.id }), [])
  await assert.rejects(owner('backup.restore', { file: '../../' + file, name: '错误' }), { status: 404 })
  const { data } = await owner('backup.export', { password })
  const broken = Buffer.from(data, 'base64')
  broken[54] ^= 1
  await assert.rejects(
    owner('backup.import', { password, data: broken.toString('base64'), name: '损坏' }),
    /损坏/
  )
  await assert.rejects(owner('backup.import', { password: password + 'x', data, name: '错误' }), /口令/)
  const clean = await start(t)
  const { id } = await clean.call('backup.import', { password, data, name: '异机恢复' })
  assert.equal((await clean.call('memory.search', { projectId: id }))[0].content, '数据')
  assert.deepEqual(await clean.call('grant.list', { projectId: id }), [])
})
test('旧版 SQL 库只读迁移并保留历史、有效和撤销授权，禁止覆盖', async (t) => {
  const dir = privateRoot()
  t.after(dir.remove)
  const file = join(dir.root, 'v01.sqlite'),
    old = new DatabaseSync(file)
  old.exec(readFileSync(new URL('./legacy.sql', import.meta.url), 'utf8'))
  const pid = 'b0537f1e-f514-4092-a9de-e2ad9f6a026c',
    now = new Date().toISOString()
  old.exec("INSERT INTO users VALUES('u','用户甲')")
  old.prepare("INSERT INTO projects VALUES(?,'u','旧记录')").run(pid)
  const snapshot = {
    kind: 'profile',
    title: '记忆',
    state: 'active',
    visibility: 'internal',
    content: '原始',
    createdAt: now,
    updatedAt: now,
    expiresAt: null,
    source: '手动录入',
  }
  old
    .prepare(
      "INSERT INTO memories VALUES('m',?,2,?,?,'profile','active','internal','记忆','新版本','手动录入',NULL)"
    )
    .run(pid, now, now)
  for (const version of [1, 2])
    old
      .prepare("INSERT INTO versions VALUES('m',?,'编辑',?)")
      .run(version, JSON.stringify({ ...snapshot, version, content: version === 2 ? '新版本' : '原始' }))
  for (const key of ['enabled', 'disabled'])
    old
      .prepare("INSERT INTO grants VALUES(?,?,'A','C','M','internal','read',?,?,?,NULL)")
      .run(
        key,
        pid,
        createHash('sha256').update(key).digest('hex'),
        now,
        key === 'disabled' ? now : null
      )
  old.close()
  const before = readFileSync(file),
    migrate = () => spawnSync(binary, ['migrate', file], { env: dir.env })
  const run = migrate()
  assert.equal(run.status, 0, run.stderr.toString())
  assert.ok(before.equals(readFileSync(file)))
  assert.equal(migrate().status, 1)
  const db = await start(null, dir)
  try {
    const route = { projectId: pid, agent: 'A', channel: 'C', model: 'M' }
    const history = await db.call('memory.history', { projectId: pid, id: 'm' })
    assert.deepEqual(
      history.map((h) => h.content),
      ['原始', '新版本']
    )
    assert.equal((await db.call('memory.bootstrap', route, 'enabled')).items[0].layer, 'personal')
    await assert.rejects(db.call('memory.bootstrap', route, 'disabled'), { status: 401 })
  } finally {
    await db.close()
  }
})
test('静态资源限制、同源和鉴权', async (t) => {
  const { base, key } = await fixture(t)
  assert.deepEqual(await (await fetch(base + '/health')).json(), { service: 'niuMark', demo: false })
  const opts = { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }
  assert.equal((await fetch(base + '/v1/workspace.list', opts)).status, 401)
  opts.headers.Authorization = 'Bearer ' + key
  assert.equal((await fetch(base + '/v1/workspace.list', opts)).status, 200)
  opts.headers.Origin = 'https://example.invalid'
  assert.equal((await fetch(base + '/v1/workspace.list', opts)).status, 403)
  for (const path of ['/.local/niumark.sqlite', '/server.mjs', '/crates/core/src/lib.rs'])
    assert.equal((await fetch(base + path)).status, 404)
  const html = await (await fetch(base)).text()
  assert.ok(html.includes('<title>牛马知微 · NiuMark</title>') && !html.includes(key))
})

test('工作区回退副本经过隔离解密与完整性验证，拒绝损坏副本和原库', async t => {
  const root = privateRoot(), backup = privateRoot()
  t.after(() => { root.remove(); backup.remove() })
  const db = await start(null, root)
  try {
    const {id:projectId}=await db.call('project.create',{name:'独立回退验证'})
    await db.call('memory.create',{projectId,title:'方案',kind:'project',content:'验收版本'})
    await db.call('backup.create',{projectId})
  } finally { await db.close() }
  cpSync(root.root, backup.root, {recursive:true})
  const verify = dir => spawnSync(binary,['verify-workspace-copy',dir],{env:root.env,encoding:'utf8'})
  const file=join(backup.root,'niumark.sqlite')
  const saved=readFileSync(file)
  const check=verify(backup.root)
  assert.equal(check.status,0,check.stderr)
  assert.deepEqual(readFileSync(file),saved)
  assert.notEqual(verify(root.root).status,0)
  writeFileSync(file,saved.subarray(0,100))
  assert.notEqual(verify(backup.root).status,0)
})
