import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Button, Dialog, Input, NativeSelect, Textarea } from "@niumalabs/ui"
import {
  memoryGet,
  memoryExtract,
  memoryConfirm,
  memoryMerge,
  memoryReplace,
  memoryHistory,
  memoryRestore,
  memoryShare,
  memoryInspect,
  memorySearch,
  type Memory,
} from "@/api/generated"
import { type Scope, formatDate } from "@/api/session"
import { Editor } from "@/shared/Editor"
import { ErrorText, type Space, useSave } from "@/shared/Workspace"
import { Feedback } from "@/shared/Feedback"

export function Extract({
  client,
  projectId,
  close,
  done,
}: Scope & { close: () => void; done: () => void }) {
  const [text, set] = useState("")
  const save = useSave(
    { client, projectId },
    async () =>
      (await memoryExtract({ client, body: { projectId, text }, throwOnError: true })).data,
  )
  const data = save.data
  return (
    <Dialog
      title="提炼候选"
      confirm={data ? "查看待确认" : "开始提炼"}
      busy={save.isPending}
      onClose={close}
      onConfirm={() => (data ? done() : save.mutate())}
    >
      {data ? (
        <p role="status">
          提炼出 {data.created.length} 条候选，跳过 {data.skipped} 条重复内容。
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            按行提取偏好、决策、经验和进度。每次最多 12 条，确认后才能被助手读取。
          </p>
          <label className="grid gap-2 text-sm">
            会议记录或会话内容
            <Textarea
              className="min-h-44"
              value={text}
              required
              maxLength={200000}
              placeholder="决定将客户汇报控制在一页。"
              onChange={(e) => set(e.target.value)}
            />
          </label>
        </>
      )}
      <ErrorText error={save.error} />
    </Dialog>
  )
}
const labels = {
  history: "版本历史",
  share: "项目共享",
  merge: "合并记忆",
  replace: "替换旧记忆",
  confirm: "确认保存",
}
type Mode = keyof typeof labels
type Props = Space & { item: Memory }
export function Review(props: Props) {
  const { item, client, projectId } = props
  const [mode, open] = useState<Mode | "continue">()
  const inspect = useQuery({
    queryKey: ["project", projectId, "inspect", item.id, item.version],
    queryFn: async ({ signal }) =>
      (
        await memoryInspect({
          client,
          signal,
          body: { projectId, id: item.id },
          throwOnError: true,
        })
      ).data,
  })
  const [compare, setCompare] = useState("")
  const [reference, read] = useState("")
  const linked = useQuery({
    queryKey: ["project", projectId, "memory", reference],
    enabled: !!reference,
    queryFn: async ({ signal }) =>
      (await memoryGet({ client, signal, throwOnError: true, body: { projectId, id: reference } }))
        .data,
  })
  const active = item.state === "active" && !item.expired
  const pending = item.state === "pending" && !item.expired
  const close = () => open(undefined)
  const data = inspect.data
  return (
    <div className="space-y-3 border-t pt-4 text-sm">
      <div className="flex flex-wrap gap-2">
        {pending && (
          <Button size="sm" disabled={!data} onClick={() => open("confirm")}>
            确认保存
          </Button>
        )}
        {pending && (
          <Button size="sm" variant="outline" onClick={() => open("replace")}>
            替换旧记忆
          </Button>
        )}
        {active && (
          <Button variant="outline" size="sm" onClick={() => open("merge")}>
            合并记忆
          </Button>
        )}
        {item.state === "handoff" && item.taskId && !item.expired && (
          <Button variant="outline" size="sm" onClick={() => open("continue")}>
            继续交接
          </Button>
        )}
        {active && ["personal", "series"].includes(item.layer ?? "") && data && (
          <Button variant="outline" size="sm" onClick={() => open("share")}>
            项目共享 · {data.targets.length}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => open("history")}>
          版本历史
        </Button>
      </div>
      {inspect.isError && (
        <Feedback error={inspect.error} paused={false} retry={() => inspect.refetch()} />
      )}
      {data?.duplicate && (
        <p>
          发现相同正文。
          <Button variant="ghost" size="sm" onClick={() => read(data.duplicate ?? "")}>
            查看原记录
          </Button>
        </p>
      )}
      {data?.conflicts.map((row) => (
        <div key={row.id}>
          <Button
            variant="ghost"
            size="sm"
            className="max-w-full"
            aria-expanded={compare === row.id}
            onClick={() => setCompare(compare === row.id ? "" : row.id)}
          >
            <span className="truncate">核对同名内容 · {row.title}</span>
          </Button>
          {compare === row.id && <p className="mt-2 whitespace-pre-wrap">{row.content}</p>}
        </div>
      ))}
      {!!data?.related.length && (
        <div className="flex flex-wrap items-center gap-1 text-muted-foreground">
          相关记忆
          {data.related.map((r) => (
            <Button
              className="max-w-full"
              key={r.id}
              variant="ghost"
              size="sm"
              onClick={() => read(r.id)}
            >
              <span className="truncate">{r.title}</span>
            </Button>
          ))}
        </div>
      )}
      {reference && (
        <Dialog
          title="关联记录"
          onClose={() => read("")}
          confirm="返回详情"
          busy={false}
          onConfirm={() => read("")}
        >
          {linked.data ? (
            <>
              <strong className="break-words">
                {linked.data.title} · v{linked.data.version}
              </strong>
              <p className="text-sm whitespace-pre-wrap break-words">{linked.data.content}</p>
            </>
          ) : (
            <Feedback
              error={linked.error}
              paused={linked.isPaused}
              retry={() => linked.refetch()}
            />
          )}
        </Dialog>
      )}
      {mode === "continue" ? (
        <Editor
          {...{ client, projectId }}
          close={close}
          initialKind="handoff"
          initialTitle={item.title}
          seed={item.content}
          taskId={item.taskId ?? undefined}
        />
      ) : (
        mode && <Change {...props} mode={mode} close={close} initial={data?.targets ?? []} />
      )}
    </div>
  )
}

function Change({
  item,
  client,
  projectId,
  workspace,
  mode,
  close,
  initial,
}: Props & { mode: Mode; close: () => void; initial: string[] }) {
  const [targets, set] = useState(initial)
  const [other, choose] = useState("")
  const [targetVersion, version] = useState(0)
  const [query, filter] = useState("")
  const body = { projectId, id: item.id, version: item.version }
  const history = useQuery({
    queryKey: ["project", projectId, "history", item.id, item.version],
    enabled: mode === "history",
    queryFn: async ({ signal }) =>
      (await memoryHistory({ client, signal, body, throwOnError: true })).data,
  })
  const list = useQuery({
    queryKey: ["project", projectId, "merge", query],
    enabled: mode === "merge" || mode === "replace",
    queryFn: async ({ signal }) =>
      (
        await memorySearch({
          client,
          signal,
          body: { projectId, query, limit: 100, view: "active" },
          throwOnError: true,
        })
      ).data.filter((r) => r.state === "active" && r.id !== item.id),
  })
  const selected = list.data?.find((r) => r.id + ":" + r.version === other)
  const opts = { client, throwOnError: true } as const
  const save = useSave(
    { client, projectId },
    async () => {
      if (mode === "history") {
        if (!targetVersion) return
        await memoryRestore({ ...opts, body: { ...body, targetVersion } })
      } else if (mode === "share") await memoryShare({ ...opts, body: { ...body, targets } })
      else if (mode === "confirm") await memoryConfirm({ ...opts, body })
      else {
        if (!selected) throw new Error("请选择有效的记忆")
        const payload = { ...body, otherId: selected.id, otherVersion: selected.version }
        if (mode === "merge") await memoryMerge({ ...opts, body: payload })
        else await memoryReplace({ ...opts, body: payload })
      }
    },
    close,
  )
  return (
    <Dialog
      title={labels[mode]}
      confirm={
        mode === "history"
          ? targetVersion
            ? "恢复所选版本"
            : "关闭"
          : mode === "share"
            ? "保存共享"
            : labels[mode]
      }
      busy={save.isPending}
      onClose={close}
      onConfirm={() => save.mutate()}
    >
      <p className="text-sm break-words">
        {item.title} · 版本 {item.version}
      </p>
      {mode === "confirm" ? (
        <p className="text-sm whitespace-pre-wrap">{item.content}</p>
      ) : mode === "history" ? (
        <div className="space-y-3 text-sm">
          {history.isPending && <p>正在读取版本…</p>}
          {history.data
            ?.slice()
            .reverse()
            .map((h) => (
              <label key={h.version} className="block space-y-1 border-t pt-3 break-words">
                <span className="flex items-center gap-2">
                  {h.version !== item.version && !item.expired && item.state !== "superseded" && (
                    <input
                      type="radio"
                      name="version"
                      aria-label={"恢复版本 " + h.version}
                      checked={targetVersion === h.version}
                      onChange={() => version(h.version)}
                    />
                  )}
                  版本 {h.version} · {h.action} · {formatDate(h.updatedAt)}
                </span>
                <strong>{h.title}</strong>
                <span className="block whitespace-pre-wrap">{h.content}</span>
              </label>
            ))}
          {targetVersion > 0 && <p>恢复后生成新版本，原版本的共享失效。</p>}
        </div>
      ) : mode === "share" ? (
        <>
          <p className="text-sm">仅共享当前版本。取消勾选即可撤回。修改正文后须重新授权。</p>
          {workspace.projects.length < 2 && <p>请先创建另一个项目。</p>}
          {workspace.projects
            .filter((p) => p.id !== projectId)
            .map((p) => (
              <label key={p.id} className="flex gap-2 break-all">
                <input
                  type="checkbox"
                  checked={targets.includes(p.id)}
                  onChange={(e) =>
                    set(e.target.checked ? [...targets, p.id] : targets.filter((id) => id !== p.id))
                  }
                />
                {p.name}
              </label>
            ))}
        </>
      ) : (
        <>
          <Input
            aria-label="查找目标记忆"
            placeholder="按标题或正文查找"
            value={query}
            onChange={(e) => {
              filter(e.target.value)
              choose("")
            }}
          />
          <NativeSelect
            required
            className="w-full"
            aria-label="目标记忆"
            value={other}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">选择生效中的长期记忆</option>
            {list.data?.map((row) => (
              <option key={row.id} value={row.id + ":" + row.version}>
                {row.title} · v{row.version}
              </option>
            ))}
          </NativeSelect>
          <p className="text-sm whitespace-pre-wrap">{selected?.content}</p>
          <p className="text-sm text-muted-foreground">
            {mode === "merge"
              ? "把目标正文追加到当前记忆，目标记忆归档。"
              : "用候选正文更新所选记忆，候选归档。"}
            沿用更严格的可见范围和更早的到期时间，原共享失效。
          </p>
        </>
      )}
      <ErrorText error={history.error ?? list.error ?? save.error} />
    </Dialog>
  )
}
