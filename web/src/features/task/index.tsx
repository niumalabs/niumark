import { useState } from "react"
import { Button, Dialog, NativeSelect, Textarea } from "@niumalabs/ui"
import {
  codexAsk,
  codexEnable,
  memoryPreview,
  type Bootstrap,
  type CodexAskResponse,
  type Grant,
} from "@/api/generated"
import { formatDate, type Scope } from "@/api/session"
import { Editor } from "@/shared/Editor"
import { ErrorText, Panel, type Space, useGrants, useSave } from "@/shared/Workspace"
import { Feedback } from "@/shared/Feedback"

export function Task(scope: Space) {
  const { workspace, projectId, client } = scope
  const list = useGrants(scope)
  const models = workspace.codexModels ?? []
  const [id, select] = useState(models.length ? "model:" + models[0] : "")
  const [confirm, ask] = useState(false)
  const [query, setQuery] = useState("")
  const model = id.startsWith("model:") ? id.slice(6) : ""
  const enable = useSave(
    scope,
    () => codexEnable({ client, body: { projectId, model }, throwOnError: true }),
    () => ask(false),
  )
  if (!list.data || list.isError)
    return <Feedback error={list.error} paused={list.isPaused} retry={() => list.refetch()} />
  const grants = list.data.filter(
    (g) =>
      !g.revokedAt &&
      !g.expired &&
      (!g.product || workspace.products?.find((p) => p.value === g.product)?.reads),
  )
  const selected = id || grants[0]?.id || ""
  const grant = model
    ? grants.find(
        (g) =>
          g.model === model &&
          g.agent === "Codex" &&
          g.channel === "ChatGPT" &&
          g.trust === "external" &&
          g.access === "read",
      )
    : grants.find((g) => g.id === selected)
  return (
    <>
      <h1 className="mb-5 text-2xl font-semibold">任务接续</h1>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(18rem,36%)_1fr]">
        <Panel title="本次任务">
          <label className="grid gap-2">
            模型与授权渠道
            <NativeSelect
              className="w-full"
              value={selected}
              onChange={(e) => select(e.target.value)}
            >
              {models.map((m) => (
                <option value={"model:" + m} key={m}>
                  Codex · {m}
                </option>
              ))}
              {grants.map((g) => (
                <option key={g.id} value={g.id}>
                  预览 · {g.agent} / {g.channel} / {g.model}
                </option>
              ))}
              {!selected && <option value="">暂无可读渠道</option>}
            </NativeSelect>
          </label>
          <label className="grid gap-2">
            任务描述
            <Textarea
              className="min-h-32"
              placeholder="继续昨天的客户汇报方案。"
              maxLength={12000}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {model && !grant ? (
            <Button onClick={() => ask(true)}>授权 Codex</Button>
          ) : !grant ? (
            <p>请先在渠道授权中添加可读渠道。</p>
          ) : (
            <p className="text-muted-foreground">
              {grant.trust === "external"
                ? "只读取明确允许外发的记忆。"
                : "当前渠道可读取内部资料。"}
              {model ? "确认发送前会重新读取并核对版本。" : "此处仅预览，不会调用模型。"}
            </p>
          )}
          {confirm && (
            <Dialog
              title="授权 Codex 读取记忆？"
              confirm="确认授权"
              onClose={() => ask(false)}
              busy={enable.isPending}
              onConfirm={() => enable.mutate()}
            >
              <p>{model} 通过 ChatGPT 只读访问本项目允许外发的记忆。每次发送需另行确认。</p>
              <ErrorText error={enable.error} />
            </Dialog>
          )}
        </Panel>
        {grant ? (
          <Loader
            key={selected + ":" + grant.id + ":" + query}
            client={client}
            projectId={projectId}
            query={query}
            grant={grant}
            model={model}
          />
        ) : (
          <Panel title="读取预览">选择有效的授权后，可在此核对将被加载的记忆。</Panel>
        )}
      </div>
    </>
  )
}
function Loader({
  client,
  projectId,
  grant,
  query,
  model,
}: Scope & { grant: Grant; query: string; model: string }) {
  const [preview, show] = useState<Bootstrap>()
  const [answer, setAnswer] = useState<CodexAskResponse>()
  const [taskId, setTask] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState<Error | null>(null)
  const [mode, save] = useState<"handoff" | "project">()
  const body = { projectId, query, model: grant.model, grantId: grant.id, taskId }
  async function load(task?: string) {
    setBusy(true)
    fail(null)
    show(undefined)
    setAnswer(undefined)
    setTask(task)
    try {
      show(
        (await memoryPreview({ client, body: { ...body, taskId: task }, throwOnError: true })).data,
      )
    } catch (e) {
      fail(e as Error)
    } finally {
      setBusy(false)
    }
  }
  const send = useSave(
    { client, projectId },
    async () => {
      if (!preview || !model || preview.choices?.length) throw new Error("请先核对读取结果")
      const expected = preview.items.map(({ id, version }) => ({ id, version }))
      show(undefined)
      return (await codexAsk({ client, body: { ...body, model, expected }, throwOnError: true }))
        .data
    },
    setAnswer,
  )
  return (
    <Panel title="读取预览">
      <Button
        variant="outline"
        disabled={busy || send.isPending || !query.trim()}
        onClick={() => {
          send.reset()
          void load()
        }}
      >
        {busy ? "正在读取…" : "读取授权记忆"}
      </Button>
      <ErrorText error={error ?? send.error} />
      {preview?.choices?.length ? (
        <>
          <p>匹配到多个任务，请选择要继续的交接。</p>
          {preview.choices.map((t) => (
            <Button
              key={t.taskId}
              className="h-auto w-full flex-col items-start whitespace-normal"
              variant="outline"
              onClick={() => load(t.taskId)}
            >
              {t.title} · {formatDate(t.updatedAt)}
              <span>{t.summary}</span>
            </Button>
          ))}
        </>
      ) : (
        preview && (
          <>
            <p role="status">
              已读取 {preview.items.length} 条 · {formatDate(preview.loadedAt)}
            </p>
            {preview.excluded && (
              <p className="text-xs text-muted-foreground">
                已排除内部 {preview.excluded.private} 条、未生效 {preview.excluded.inactive}{" "}
                条、过期 {preview.excluded.expired} 条，另省略 {preview.omitted ?? 0} 条。
              </p>
            )}
            {preview.items.map((i) => (
              <div key={i.id} className="space-y-2 border-t pt-3">
                <strong>
                  {i.title} · v{i.version}
                </strong>
                <p className="whitespace-pre-wrap">{i.content}</p>
                <small>
                  {i.reason}
                  {i.truncated && " · 已截断"}
                </small>
              </div>
            ))}
            {model && <Button onClick={() => send.mutate()}>确认发送给 Codex</Button>}
          </>
        )
      )}
      {send.isPending && <p role="status">正在等待 Codex 回复…</p>}
      {answer && (
        <>
          <p>
            记忆读取 {formatDate(answer.loadedAt)} · 模型启动 {formatDate(answer.launchedAt)}
          </p>
          {answer.sources?.map((row, i) => (
            <p className="text-xs text-muted-foreground" key={i}>
              {row.title} · v{row.version} · {row.reason}
            </p>
          ))}
          <p className="whitespace-pre-wrap">{answer.answer}</p>
          <p>已提炼 {answer.extraction.created.length} 条候选，等待确认。</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => save("handoff")}>保存为交接</Button>
            <Button variant="outline" onClick={() => save("project")}>
              保存为记忆
            </Button>
          </div>
          {mode && (
            <Editor
              client={client}
              projectId={projectId}
              initialKind={mode}
              model={model}
              taskId={
                mode === "handoff"
                  ? (taskId ?? answer.sources?.find((r) => r.taskId)?.taskId ?? undefined)
                  : undefined
              }
              initialTitle={query.split("\n")[0].slice(0, 100)}
              seed={answer.answer}
              close={() => save(undefined)}
            />
          )}
        </>
      )}
    </Panel>
  )
}
