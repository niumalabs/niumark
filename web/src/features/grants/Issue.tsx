import { useState } from "react"
import { Button, Dialog, Input, NativeSelect, Textarea } from "@niumalabs/ui"
import { connectionCreate, grantCreate } from "@/api/generated"
import { ErrorText, type Space, useSave } from "@/shared/Workspace"

type Mode = "新增授权" | "配置 Codex Hook" | "添加产品连接"
export function Issue(scope: Space) {
  const [mode, set] = useState<Mode>()
  const [secret, display] = useState("")
  const close = () => set(undefined)
  return (
    <div className="flex flex-wrap gap-2">
      {!!scope.workspace.codexModels?.length && (
        <Button variant="outline" onClick={() => set("配置 Codex Hook")}>
          配置 Codex Hook
        </Button>
      )}
      <Button variant="outline" onClick={() => set("添加产品连接")}>
        添加产品连接
      </Button>
      <Button onClick={() => set("新增授权")}>新增授权</Button>
      {mode && <Form {...scope} mode={mode} close={close} reveal={display} />}
      {secret && (
        <Dialog
          title="保存连接凭据"
          confirm="已保存"
          onConfirm={() => display("")}
          onClose={() => display("")}
          busy={false}
        >
          <p className="text-sm">
            密钥只显示一次。请保存到受信任的客户端，勿粘贴到会话或项目文件。
          </p>
          <Textarea
            className="min-h-60 font-mono"
            aria-label="一次性凭据"
            value={secret}
            readOnly
            onFocus={(e) => e.target.select()}
          />
        </Dialog>
      )}
    </div>
  )
}
function Form({
  client,
  projectId,
  workspace,
  mode,
  close,
  reveal,
}: Space & { mode: Mode; close: () => void; reveal: (s: string) => void }) {
  const hook = mode === "配置 Codex Hook"
  const connection = mode === "添加产品连接"
  const products = workspace.products ?? []
  const [product, select] = useState(products[0]?.value ?? "")
  const adapter = products.find((a) => a.value === product)
  const [origin, from] = useState("")
  const [model, pick] = useState(hook ? (workspace.codexModels?.[0] ?? "") : "")
  const [agent, setAgent] = useState(hook ? "Codex" : "")
  const [channel, setChannel] = useState(hook ? "Codex Hook" : "")
  const [expires, date] = useState("")
  const [internal, trust] = useState(false)
  const [contribute, access] = useState(false)
  const save = useSave(
    { client, projectId },
    async () => {
      const expiresAt = expires ? new Date(expires).toISOString() : null
      if (connection)
        return (
          await connectionCreate({
            client,
            body: { projectId, product, origin, model, expiresAt },
            throwOnError: true,
          })
        ).data
      const body = {
        projectId,
        agent,
        channel,
        model,
        expiresAt,
        trust: internal ? ("internal" as const) : ("external" as const),
        access: contribute ? ("contribute" as const) : ("read" as const),
      }
      const { data } = await grantCreate({ client, body, throwOnError: true })
      return { ...body, ...data }
    },
    (data) => {
      close()
      if (!hook) reveal(JSON.stringify({ ...data, baseUrl: location.origin }, null, 2))
    },
  )
  return (
    <Dialog
      title={mode}
      confirm="确认授权"
      onConfirm={() => save.mutate()}
      onClose={close}
      busy={save.isPending}
    >
      <div className="grid gap-4 text-sm [&>label]:grid [&>label]:gap-1.5">
        {connection ? (
          <>
            <label>
              来源产品
              <NativeSelect
                value={product}
                onChange={(e) => {
                  select(e.target.value)
                  from("")
                }}
              >
                {products.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label>
              {adapter?.originLabel}
              <Input
                value={origin}
                required
                maxLength={120}
                onChange={(e) => from(e.target.value)}
              />
            </label>
            <p>
              {adapter?.reads
                ? "仅允许读取授权外发内容和提交候选。"
                : "仅允许提交候选，无法读取记忆。"}
            </p>
          </>
        ) : hook ? (
          <p>只为当前项目和指定模型建立外部只读授权。目录绑定和 Hook 安装请在项目接入中核对。</p>
        ) : (
          <>
            <label>
              助手名称
              <Input
                value={agent}
                required
                maxLength={60}
                onChange={(e) => setAgent(e.target.value)}
              />
            </label>
            <label>
              渠道名称
              <Input
                value={channel}
                required
                maxLength={80}
                onChange={(e) => setChannel(e.target.value)}
              />
            </label>
            <label>
              读取范围
              <NativeSelect
                value={internal ? "internal" : "external"}
                onChange={(e) => trust(e.target.value === "internal")}
              >
                <option value="external">外部 · 仅允许外发的记忆</option>
                <option value="internal">内部 · 可读取内部资料</option>
              </NativeSelect>
            </label>
            <label>
              操作权限
              <NativeSelect
                value={contribute ? "contribute" : "read"}
                onChange={(e) => access(e.target.value === "contribute")}
              >
                <option value="read">只读</option>
                <option value="contribute">读取、提交候选和保存交接</option>
              </NativeSelect>
            </label>
          </>
        )}
        {(!connection || adapter?.reads) && (
          <label>
            模型标识
            <Input required maxLength={80} value={model} onChange={(e) => pick(e.target.value)} />
          </label>
        )}
        <label>
          到期时间（留空{workspace.demo === undefined ? "默认 90 天" : "长期有效"}）
          <Input type="datetime-local" value={expires} onChange={(e) => date(e.target.value)} />
        </label>
      </div>
      <ErrorText error={save.error} />
    </Dialog>
  )
}
