import { expect, test as base } from "@playwright/test"
import process from "node:process"
import { start } from "../../test/fixture.mjs"

const test = base.extend({
  db: async ({ page }, use) => {
    const errors = []
    page.on("pageerror", (e) => errors.push(e.message))
    const db = await start(null, undefined, "demo")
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
const shot = async (page, name) => {
  if (process.env.NIUMARK_SHOTS)
    await page.screenshot({
      animations: "disabled",
      path: process.env.NIUMARK_SHOTS + "/" + name + ".png",
    })
}
test.beforeEach(async ({ page, db }) => {
  await page.goto(db.url)
  await expect(page.getByRole("heading", { name: "项目记忆库" })).toBeVisible()
  await expect(page.getByRole("article")).toBeVisible()
})

test("检索、键盘、版本、遗忘与重载项目", async ({ page }) => {
  await btn(page, "项目记忆").focus()
  await page.keyboard.press("Enter")
  const results = page.getByRole("region", { name: "检索结果" })
  const result = results.getByRole("button", { name: /客户汇报方案与呈现原则/ })
  await result.click()
  await expect(page.getByRole("article")).toContainText("待决策事项")
  await shot(page, "review")
  await btn(page, "新增记忆").click()
  await page.getByLabel("标题", { exact: true }).fill("迁移验收")
  await page.getByRole("textbox", { name: "正文", exact: true }).fill("本地核对")
  await btn(page, "保存记忆").click()
  await results.getByRole("button", { name: /迁移验收/ }).click()
  await btn(page, "编辑").click()
  await page.getByRole("textbox", { name: "正文", exact: true }).fill("验证第二版")
  await btn(page, "保存记忆").click()
  await expect(page.getByRole("article")).toContainText("版本 2")
  await btn(page, "遗忘").click()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await btn(page, "遗忘").click()
  await btn(page, "确认遗忘").click()
  await expect(page.getByText("迁移验收")).toHaveCount(0)
  await page.getByRole("searchbox").fill("ZZZ999noresult")
  await btn(page, "搜索").click()
  await expect(btn(page, "清除筛选")).toBeVisible()
  await btn(page, "清除筛选").click()
  await page.getByLabel("当前项目").selectOption({ label: "云帆制造" })
  await page.reload()
  await expect(page.getByText("产线改造计划").first()).toBeVisible()
})

test("撤权二次确认、深色和窄屏", async ({ page, db }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await btn(page, "切换深色").click()
  await expect(page.locator("html")).toHaveClass(/dark/)
  await expect(page.getByRole("article")).toBeVisible()
  await shot(page, "narrow")
  expect(
    await page.evaluate(() => globalThis.document.body.scrollWidth <= globalThis.innerWidth),
  ).toBe(true)
  await btn(page, "渠道授权").click()
  await btn(page, "撤销授权").click()
  await expect(page.getByRole("dialog")).toContainText("星河科技")
  await expect(page.getByRole("dialog")).toContainText("示例助手")
  await btn(page, "确认撤销").click()
  await expect(page.getByText("当前没有符合条件的授权。")).toBeVisible()
  await btn(page, "已失效").click()
  await expect(page.getByText("已撤销", { exact: true })).toBeVisible()
  const { projects } = await db.call("workspace.list")
  const [grant] = await db.call("grant.list", { projectId: projects[0].id })
  expect(grant.revokedAt).toBeTruthy()
  await btn(page, "退出").click()
  await expect(page.getByText("会话已结束")).toBeVisible()
  await expect(page.getByText("示例助手", { exact: false })).toHaveCount(0)
})

test("拒绝、重试、切换项目后迟到的旧响应", async ({ page }) => {
  await page.route(
    "**/v1/memory.search",
    (r) => r.fulfill({ status: 403, json: { error: "无权" } }),
    { times: 1 },
  )
  await btn(page, "个人画像").click()
  await expect(page.getByRole("alert")).toContainText("无权访问")
  await btn(page, "重试").click()
  await expect(page.getByRole("article")).toContainText("技术文档的写作偏好")
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const delayed = page.waitForRequest("**/v1/memory.search")
  await page.route(
    "**/v1/memory.search",
    async (r) => {
      const response = await r.fetch()
      await gate
      await r.fulfill({ response })
    },
    { times: 1 },
  )
  await btn(page, "全部").click()
  await delayed
  await page.getByLabel("当前项目").selectOption({ label: "云帆制造" })
  await expect(page.getByRole("article")).toContainText("产线改造计划")
  release()
  await page.getByLabel("当前项目").selectOption({ label: "个人工作" })
  await expect(page.getByText("还没有记忆")).toBeVisible()
  await expect(page.getByText("客户汇报方案与呈现原则")).toHaveCount(0)
})
