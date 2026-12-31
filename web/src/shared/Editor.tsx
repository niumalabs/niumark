import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Dialog, Input, NativeSelect, Textarea } from "@niumalabs/ui"
import { handoffSave, memoryCreate, memoryUpdate, memoryForget, type Memory } from "@/api/generated"
import type { Scope } from "@/api/session"
import { kinds } from "./kinds"
import { localTime } from "./Workspace"
export const layers: Record<string, string> = {
  personal: "个人",
  series: "牛马系列",
  project: "项目",
  task: "任务",
  session: "会话",
}

type Props = Scope & { close: () => void }
function useChange({ projectId, close }: Props, run: () => Promise<unknown>) {
  const cache = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: async () => {
      close()
      await cache.invalidateQueries({ queryKey: ["project", projectId] })
    },
  })
}
export function Editor(
  props: Props & {
    item?: Memory
    initialKind?: Memory["kind"]
    taskId?: string
    seed?: string
    initialTitle?: string
    model?: string
  },
) {
  const { client, projectId, close } = props
  const [item] = useState(props.item)
  const [operationId] = useState(() => crypto.randomUUID())
  const hand = (item?.kind ?? props.initialKind) === "handoff"
  const [until, setUntil] = useState(() =>
    localTime(item?.expiresAt ?? (hand ? new Date(Date.now() + 604800000).toISOString() : null)),
  )
  const [layer, setLayer] = useState(item?.layer ?? "project")
  const [title, setTitle] = useState(item?.title ?? props.initialTitle ?? "")
  const [content, setContent] = useState(item?.content ?? props.seed ?? "")
  const [kind, setKind] = useState<Exclude<Memory["kind"], "handoff">>(
    item?.kind === "profile" || item?.kind === "experience"
      ? item.kind
      : props.initialKind === "experience"
        ? "experience"
        : "project",
  )
  const [external, setExternal] = useState(item?.visibility === "external")
  const save = useChange(props, async () => {
    const data = {
      projectId,
      kind,
      title,
      content,
      visibility: external ? ("external" as const) : ("internal" as const),
      expiresAt: until ? new Date(until).toISOString() : null,
      layer,
      savedFromCodex: props.model,
    }
    if (item)
      return memoryUpdate({
        client,
        body: { ...data, kind: hand ? "handoff" : kind, id: item.id, version: item.version },
        throwOnError: true,
      })
    if (hand)
      return handoffSave({
        client,
        body: { ...data, taskId: props.taskId, newTask: !props.taskId },
        throwOnError: true,
      })
    return memoryCreate({ client, body: { ...data, operationId }, throwOnError: true })
  })
  return (
    <Dialog
      title={item ? "编辑记忆 · 版本 " + item.version : hand ? "保存交接" : "新增记忆"}
      confirm={hand ? "确认交接" : "保存记忆"}
      busy={save.isPending}
      onConfirm={save.mutate}
      onClose={close}
    >
      {!hand ? (
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-2 text-sm">
            类型
            <NativeSelect
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as typeof kind)
                if (!item) setLayer(e.target.value === "profile" ? "personal" : "project")
              }}
            >
              {(["profile", "project", "experience"] as const).map((k) => (
                <option key={k} value={k}>
                  {kinds[k]}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="grid gap-2 text-sm">
            层级
            <NativeSelect value={layer} onChange={(e) => setLayer(e.target.value)}>
              {Object.entries(layers)
                .filter(([key]) => key !== "session")
                .map(([key, text]) => (
                  <option key={key} value={key}>
                    {text}
                  </option>
                ))}
            </NativeSelect>
          </label>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          记录已完成、待办和下一步。交接最长保留 30 天。
        </p>
      )}
      <label className="grid gap-2 text-sm">
        标题
        <Input value={title} required maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="grid gap-2 text-sm">
        正文
        <Textarea
          value={content}
          required
          maxLength={12000}
          onChange={(e) => setContent(e.target.value)}
        />
      </label>
      <label className="grid gap-2 text-sm">
        {hand ? "交接截止时间" : "到期时间（留空长期有效）"}
        <Input
          type="datetime-local"
          required={hand}
          value={until}
          onChange={(e) => setUntil(e.target.value)}
        />
      </label>
      {item && (
        <p className="text-xs text-muted-foreground">修改将生成新版本，并取消旧版本的项目共享。</p>
      )}
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1 accent-primary"
          checked={external}
          onChange={(e) => setExternal(e.target.checked)}
        />
        允许本项目已授权的外部渠道读取此内容
      </label>
      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          {save.error.message}
        </p>
      )}
    </Dialog>
  )
}

export function Forget(props: Props & { item: Memory }) {
  const { client, projectId, close } = props
  const [item] = useState(props.item)
  const forget = useChange(props, () =>
    memoryForget({
      client,
      body: { projectId, id: item.id, version: item.version },
      throwOnError: true,
    }),
  )
  return (
    <Dialog
      title="遗忘这条记忆？"
      confirm="确认遗忘"
      destructive
      busy={forget.isPending}
      onConfirm={forget.mutate}
      onClose={close}
    >
      <p className="text-sm leading-6 break-words">
        将移除「{item.title}」及其在线历史，当前版本为 {item.version}。已导出的备份仍需单独处理。
      </p>
      {forget.isError && <p role="alert">{forget.error.message}</p>}
    </Dialog>
  )
}
