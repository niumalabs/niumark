import { expect, test as base } from "@playwright/test"
import { start } from "../../test/fixture.mjs"
const test = base.extend({
  db: async ({ page }, use) => {
    const db = await start(null)
    const errors = []
    page.on("pageerror", (e) => errors.push(e.message))
    await page.route("**/v1/codex.ask", async (route) => {
      errors.push("不应调用模型")
      await route.abort()
    })
    try {
      await use(db)
      expect(errors).toEqual([])
    } finally {
      await db.close()
      db.dir.remove()
    }
  },
})
const btn = (page, name) => page.getByRole("button", { name, exact: true })
const field = (page, name) => page.getByLabel(name, { exact: true })
const modal = (page) => page.getByRole("dialog")
test.beforeEach(async ({ page, db }) => {
  await page.goto(db.url)
  await btn(page, "创建第一个项目").click()
  await field(page, "项目名称").fill("验收项目")
  await btn(page, "创建项目").click()
  await expect(page.getByText("还没有记忆")).toBeVisible()
})
test("提炼、确认、共享、修改失效和版本恢复", async ({ page, db }) => {
  const {
    projects: [{ id: projectId }],
  } = await db.call("workspace.list")
  const target = await db.call("project.create", { name: "共享项目" })
  await page.reload()
  await btn(page, "提炼候选").click()
  await field(page, "会议记录或会话内容").fill("默认使用中文进行汇报。")
  await btn(page, "开始提炼").click()
  await btn(page, "查看待确认").click()
  await btn(page, "确认保存").click()
  await btn(modal(page), "确认保存").click()
  await page.getByLabel("记忆状态").selectOption("active")
  await btn(page, "项目共享 · 0").click()
  await field(page, "共享项目").check()
  await btn(page, "保存共享").click()
  await expect(btn(page, "项目共享 · 1")).toBeVisible()
  const settings = () => db.call("project.settings", { projectId: target.id })
  expect((await settings()).incoming.length).toBe(1)
  await btn(page, "编辑").click()
  await page.getByRole("textbox", { name: "正文", exact: true }).fill("请使用双语")
  await btn(page, "保存记忆").click()
  await expect(btn(page, "项目共享 · 0")).toBeVisible()
  expect((await settings()).incoming.length).toBe(0)
  await btn(page, "版本历史").click()
  await field(page, "恢复版本 2").check()
  await btn(page, "恢复所选版本").click()
  await expect(page.getByRole("article")).toContainText("版本 4")
  expect((await db.call("memory.search", { projectId }))[0].content).toContain("默认使用中文")
})
test("交接、外发授权、切换模型清空预览、审计和快照恢复", async ({ page, db }) => {
  await btn(page, "保存交接").click()
  await field(page, "标题").fill("客户汇报")
  await page
    .getByRole("textbox", { name: "正文", exact: true })
    .fill("已完成架构分析，下一步补充验收指标。")
  await modal(page).getByRole("checkbox").check()
  await btn(page, "确认交接").click()
  await expect(page.getByRole("article")).toContainText("客户汇报")
  const {
    projects: [{ id: projectId }],
  } = await db.call("workspace.list")
  await db.call("memory.create", {
    projectId,
    title: "内部客户汇报",
    content: "NEVER_SEND",
    kind: "project",
  })
  await btn(page, "任务接续").click()
  await page.getByLabel("任务描述").fill("继续客户汇报")
  await btn(page, "授权 Codex").click()
  await btn(page, "确认授权").click()
  await btn(page, "读取授权记忆").click()
  await expect(btn(page, "确认发送给 Codex")).toBeVisible()
  await expect(page.getByText(/已完成架构分析/)).toBeVisible()
  await expect(page.getByText(/NEVER_SEND/)).toHaveCount(0)
  await page.getByLabel("模型与授权渠道").selectOption({ index: 1 })
  await expect(btn(page, "确认发送给 Codex")).toHaveCount(0)
  await expect(page.getByText(/已完成架构分析/)).toHaveCount(0)
  await btn(page, "访问审计").click()
  await expect(page.getByText("创建授权")).toBeVisible()
  await btn(page, "备份恢复").click()
  await btn(page, "立即备份").click()
  await btn(page, "确认立即备份").click()
  await expect(page.getByText("快照已创建。")).toBeVisible()
  await btn(page, "恢复到新项目").first().click()
  await field(page, "新项目名称").fill("独立恢复")
  await btn(modal(page), "恢复到新项目").click()
  await expect(page.getByRole("article")).toBeVisible()
  const copy = (await db.call("workspace.list")).projects.find((p) => p.name === "独立恢复")
  await expect(field(page, "当前项目")).toHaveValue(copy.id)
  expect(await db.call("grant.list", { projectId: copy.id })).toEqual([])
  expect((await db.call("memory.search", { projectId: copy.id })).length).toBe(2)
})
test("产品预览、凭据仅展示一次与窄屏", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 })
  await btn(page, "项目接入").click()
  await field(page, "来源 JSON").fill(
    JSON.stringify({
      projectId: "A",
      id: "1",
      title: "项目验收",
      decision: "只交付通过验收的版本",
    }),
  )
  await btn(page, "预览资料").click()
  await btn(page, "提交候选").click()
  await expect(page.getByText(/已提交，请/)).toBeVisible()
  await btn(page, "渠道授权").click()
  await btn(page, "新增授权").click()
  await field(page, "助手名称").fill("模拟助手")
  await field(page, "渠道名称").fill("测试")
  await field(page, "模型标识").fill("A")
  await btn(page, "确认授权").click()
  const key = JSON.parse(await field(page, "一次性凭据").inputValue()).secret
  expect(key.length).toBeGreaterThan(20)
  await btn(page, "已保存").click()
  await expect(page.getByText("模拟助手 · A")).toBeVisible()
  expect(await page.content()).not.toContain(key)
  for (const name of ["项目接入", "访问审计", "备份恢复", "任务接续", "渠道授权", "记忆审阅"]) {
    await btn(page, name).click()
    await page.getByRole("heading", { level: 1 }).waitFor()
    expect(
      await page.evaluate(() => globalThis.document.body.scrollWidth <= globalThis.innerWidth),
      name,
    ).toBe(true)
  }
})
