// Isolated local demonstration against the real Rust service. No model is contacted.
import { fixture } from '../test/fixture.mjs'
import { connect, runWithMemory } from '../client.mjs'
const db = await fixture(null)
try {
  const first = connect(db.base, await db.grant())
  const title = '客户汇报方案'
  const candidate = await first('memory.propose', {
    kind: 'project',
    title,
    content: '控制在一页，优先展示结论和待决策事项。',
  })
  await db.owner('memory.confirm', candidate)
  await first('handoff.save', { title, content: '已完成架构分析，下一步补充风险及验收指标。' })
  const second = await db.grant({ agent: 'Codex', model: '示例模型 B', channel: '本机演示' })
  const items = await runWithMemory(db.base, [second], '继续昨天的客户汇报方案。')
  for (const item of items) console.log(item.title, item.content)
} finally {
  await db.close()
  db.dir.remove()
}
