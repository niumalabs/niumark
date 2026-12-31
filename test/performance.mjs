import { start } from './fixture.mjs'
import { connect } from '../client.mjs'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
const db = await start(null)
const rss = () =>
  Number(
    (Number(execFileSync('/bin/ps', ['-p', String(db.pid), '-o', 'rss=']).toString()) / 1024).toFixed(2)
  )
try {
  const cold = rss()
  const projectId = (await db.call('project.create', { name: '测试' })).id
  const binding = { projectId, agent: '验收', channel: '本机', model: '回归', trust: 'external' }
  const route = { ...binding, ...(await db.call('grant.create', binding)) }
  const call = connect(db.base, route)
  for (let i = 0; i < 200; i++) {
    await db.call('memory.create', {
      projectId,
      kind: 'project',
      title: (i % 10 === 0 ? '客户汇报' : '项目会议') + i,
      content: '本周进度已完成，下一步补充验收指标。'.repeat(3),
      visibility: 'external',
    })
  }
  const measure = async (query) => {
    const times = []
    for (let i = 0; i < 31; i++) {
      const start = performance.now()
      await call('memory.bootstrap', { query })
      times.push(performance.now() - start)
    }
    const first = Math.round(times.shift())
    times.sort((a, b) => a - b)
    return { firstMs: first, p50Ms: +times[14].toFixed(2), p95Ms: +times[28].toFixed(2), rssMiB: rss() }
  }
  const keyword = await measure('汇报')
  const named = await measure('继续昨天的客户汇报')
  console.log(JSON.stringify({ coldMiB: cold, rows: 200, keyword, named }))
} finally {
  await db.close()
  db.dir.remove()
}
