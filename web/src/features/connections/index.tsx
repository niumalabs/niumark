import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Button, Dialog, Input, NativeSelect, Textarea } from "@niumalabs/ui"
import {
  auditList,
  projectMap,
  projectUnmap,
  projectAutomation,
  productPreview,
  productPropose,
} from "@/api/generated"
import { type Scope, formatDate } from "@/api/session"
import { type Space, Panel, ErrorText, useSave, useSettings } from "@/shared/Workspace"
import { Feedback } from "@/shared/Feedback"

export function Settings(scope: Space) {
  const { client, projectId, workspace } = scope
  const data = useSettings(scope)
  const [path, set] = useState("")
  const [remove, ask] = useState("")
  const opts = { client, throwOnError: true } as const
  const map = useSave(
    scope,
    () => projectMap({ ...opts, body: { projectId, path } }),
    () => set(""),
  )
  const unmap = useSave(
    scope,
    () => projectUnmap({ ...opts, body: { projectId, path: remove } }),
    () => ask(""),
  )
  const auto = useSave(scope, () =>
    projectAutomation({ ...opts, body: { projectId, extract: !data.data?.extract } }),
  )
  if (!data.data || data.isError)
    return <Feedback error={data.error} paused={data.isPaused} retry={() => data.refetch()} />
  const { roots, incoming, extract } = data.data
  return (
    <>
      <h1 className="mb-5 text-2xl font-semibold">项目接入</h1>
      <div className="grid items-start gap-5 md:grid-cols-2">
        <div className="grid min-w-0 gap-5">
          <Panel title="项目目录">
            <p className="text-muted-foreground">
              {workspace.hookCommand
                ? "绑定本机真实目录，配置对应模型的 Codex Hook 授权后，按需安装钩子。"
                : "登记客户端提交的绝对路径。服务端不访问该目录，客户端仍需单独授权。"}
            </p>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                map.mutate()
              }}
            >
              <Input
                required
                value={path}
                onChange={(e) => set(e.target.value)}
                aria-label="项目绝对目录"
                placeholder="/Users/…/project"
              />
              <Button disabled={map.isPending}>绑定目录</Button>
            </form>
            <ErrorText error={map.error} />
            {roots.map((r) => (
              <div key={r} className="space-y-2 border-t pt-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="break-all">{r}</span>
                  <Button variant="outline" size="sm" onClick={() => ask(r)}>
                    解除绑定
                  </Button>
                </div>
                {workspace.hookCommand && (
                  <code className="block rounded-lg bg-muted p-3 text-xs break-all select-all">
                    {workspace.hookCommand + " '" + r.replaceAll("'", "'\\''") + "'"}
                  </code>
                )}
              </div>
            ))}
            {remove && (
              <Dialog
                title="解除目录绑定？"
                confirm="解除绑定"
                destructive
                onClose={() => ask("")}
                onConfirm={() => unmap.mutate()}
                busy={unmap.isPending}
              >
                <p className="break-all">{remove}</p>
                <p>此操作不会删除目录或撤销已有渠道凭据。</p>
                <ErrorText error={unmap.error} />
              </Dialog>
            )}
          </Panel>
          <Panel title="自动提炼">
            <label className="flex gap-2">
              <input
                type="checkbox"
                checked={extract}
                disabled={auto.isPending}
                onChange={() => auto.mutate()}
              />
              允许从本项目的任务回复中提炼候选
            </label>
            <p className="text-muted-foreground">
              候选需人工确认。
              {workspace.hookCommand
                ? "适用于内置 Codex 及已启用的项目钩子。"
                : "外部客户端须显式提交待提炼内容。"}
            </p>
            <ErrorText error={auto.error} />
          </Panel>
          <Panel title="其他项目共享给我">
            {!incoming.length && (
              <p className="text-muted-foreground">暂无共享的个人或系列记忆。</p>
            )}
            {incoming.map((r) => (
              <p key={r.id}>
                {r.name} · {r.title} · v{r.version} ·{" "}
                {r.visibility === "external" ? "允许外发" : "仅内部"}
              </p>
            ))}
          </Panel>
        </div>
        <Product {...scope} />
      </div>
    </>
  )
}

function Product(scope: Space) {
  const { client, projectId, workspace } = scope
  const products = workspace.products ?? []
  const [product, choose] = useState(products[0]?.value ?? "")
  const [value, edit] = useState("")
  const [message, notice] = useState("")
  const opts = { client, throwOnError: true } as const
  const preview = useSave(scope, async () => {
    let input: Record<string, unknown>
    try {
      input = JSON.parse(value)
    } catch {
      throw new Error("请填写合法的 JSON 对象")
    }
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("请输入对象")
    const body = { product, projectId, input }
    const result = await productPreview({ ...opts, body })
    return { body, fact: result.data }
  })
  const propose = useSave(
    scope,
    async () => {
      if (!preview.data) throw new Error("请先预览")
      return (await productPropose({ ...opts, body: preview.data.body })).data
    },
    (d) => {
      notice(d.duplicate ? "已存在相同内容" : "已提交，请在记忆库筛选待确认。")
      preview.reset()
      edit("")
    },
  )
  const busy = preview.isPending || propose.isPending
  const clear = () => {
    notice("")
    preview.reset()
    propose.reset()
  }
  const fact = preview.data?.fact
  return (
    <Panel title="产品资料导入">
      <p className="text-muted-foreground">
        粘贴来源产品导出的 JSON，核对将要写入的字段。持续接入请在渠道授权中添加产品连接。
      </p>
      <label className="grid gap-2">
        来源产品
        <NativeSelect
          disabled={busy}
          value={product}
          onChange={(e) => {
            choose(e.target.value)
            edit("")
            clear()
          }}
        >
          {products.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="grid gap-2">
        来源 JSON
        <Textarea
          className="min-h-48 font-mono"
          disabled={busy}
          value={value}
          placeholder={
            product === "NiuMail"
              ? "需要 mailbox、messageId、subject 和 excerpt"
              : product === "NiuMastra"
                ? "需要 projectId、id、title 和 decision"
                : "需要已采纳的 adopted 和同一结果的 customer"
          }
          onChange={(e) => {
            edit(e.target.value)
            clear()
          }}
        />
      </label>
      <Button variant="outline" disabled={!value.trim() || busy} onClick={() => preview.mutate()}>
        预览资料
      </Button>
      {fact && (
        <div className="space-y-3 border-t pt-3">
          <p>
            {fact.origin} · {fact.ref}
          </p>
          <strong>{fact.title}</strong>
          <p className="whitespace-pre-wrap">{fact.content}</p>
          <Button disabled={busy} onClick={() => propose.mutate()}>
            提交候选
          </Button>
        </div>
      )}
      <ErrorText error={preview.error ?? propose.error} />
      {message && <p role="status">{message}</p>}
    </Panel>
  )
}
export function Audit({ projectId, client }: Scope) {
  const result = useQuery({
    queryKey: ["project", projectId, "audit"],
    queryFn: async ({ signal }) =>
      (await auditList({ client, body: { projectId }, signal, throwOnError: true })).data,
  })
  if (!result.data || result.isError)
    return <Feedback error={result.error} paused={result.isPaused} retry={() => result.refetch()} />
  return (
    <>
      <h1 className="mb-5 text-2xl font-semibold">访问审计</h1>
      <Panel title="最近的项目操作">
        {!result.data.length && <p>暂无访问记录。</p>}
        {result.data.map((row, index) => (
          <details key={row.seq ?? row.at + index} className="border-t pt-3">
            <summary className="cursor-pointer text-sm">
              <span className="mr-4 text-muted-foreground">{formatDate(row.at)}</span>
              <strong>{labels[row.event] ?? row.event}</strong>{" "}
              {[row.agent, row.channel, row.model].filter(Boolean).join(" · ")}
            </summary>
            <pre className="mt-2 rounded-lg bg-muted p-3 text-xs break-all whitespace-pre-wrap">
              {row.event}
              {"\n"}
              {JSON.stringify(row.detail, null, 2)}
            </pre>
          </details>
        ))}
      </Panel>
    </>
  )
}

const labels: Record<string, string> = {
  "codex.ask": "Codex 授权读取",
  "memory.bootstrap": "会话授权读取",
  "hook.load": "钩子授权读取",
  denied: "已拒绝",
  "memory.get": "查看详情",
  "memory.search": "授权检索",
  "grant.create": "创建授权",
  "grant.revoke": "撤销授权",
  "project.create": "新建项目",
  "memory.forget": "删除记忆",
  "memory.extract": "提炼候选",
  "memory.share": "更新共享",
  "project.map": "绑定目录",
  "project.unmap": "解除绑定",
  "project.automation": "自动提炼设置",
  "backup.create": "创建备份",
  "memory.propose": "提交候选",
  "handoff.save": "保存交接",
  "product.propose": "接收产品资料",
}
