import { useState } from "react"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { Button, FilterBar, Input } from "@niumalabs/ui"
import {
  BookOpen,
  FileText,
  History,
  Lightbulb,
  LockKeyhole,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserRound,
} from "lucide-react"
import { memoryGet, memorySearch, type Memory } from "@/api/generated"
import { formatDate } from "@/api/session"
import { Feedback } from "@/shared/Feedback"
import { canEdit, choices, kinds, status } from "./model"
import { Editor, Forget, layers } from "@/shared/Editor"
import { type Space } from "@/shared/Workspace"
import { NativeSelect } from "@niumalabs/ui"
import { Review, Extract } from "./Review"

const icons = { project: FileText, experience: Lightbulb, handoff: History, profile: UserRound }
const size = 20

export function Library(scope: Space) {
  const [query, setQuery] = useState("")
  const [draft, setDraft] = useState("")
  const [kind, setKind] = useState<Memory["kind"]>()
  const [adding, add] = useState<"project" | "handoff" | "extract">()
  const [view, filter] = useState<"all" | "active" | "pending" | "archive">("all")
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">项目记忆库</h1>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => add("extract")}>
            提炼候选
          </Button>
          <Button variant="outline" onClick={() => add("handoff")}>
            保存交接
          </Button>
          <Button type="button" onClick={() => add("project")}>
            <Plus />
            新增记忆
          </Button>
        </div>
      </div>
      <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
          <FilterBar
            label="按类型筛选"
            choices={choices}
            value={kind ?? ""}
            onChange={(id) => setKind(id in kinds ? (id as Memory["kind"]) : undefined)}
          />
          <NativeSelect
            aria-label="记忆状态"
            value={view}
            onChange={(e) => filter(e.target.value as typeof view)}
          >
            <option value="all">全部状态</option>
            <option value="active">生效中</option>
            <option value="pending">待确认</option>
            <option value="archive">已归档</option>
          </NativeSelect>
          <form
            role="search"
            className="flex w-full gap-2 sm:w-80"
            onSubmit={(e) => {
              e.preventDefault()
              setQuery(draft.trim())
            }}
          >
            <Input
              type="search"
              aria-label="搜索项目记忆"
              className="h-9"
              maxLength={1000}
              placeholder="搜索标题或正文"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                if (!e.target.value) setQuery("")
              }}
            />
            <Button type="submit" variant="outline">
              <Search />
              搜索
            </Button>
          </form>
        </div>
        <Results
          key={view + (kind ?? "") + ":" + query}
          view={view}
          {...scope}
          query={query}
          kind={kind}
          reset={() => {
            setQuery("")
            setDraft("")
            setKind(undefined)
            filter("all")
          }}
        />
      </div>
      {adding === "extract" ? (
        <Extract
          {...scope}
          done={() => {
            add(undefined)
            filter("pending")
            setKind(undefined)
            setDraft("")
            setQuery("")
          }}
          close={() => add(undefined)}
        />
      ) : (
        adding && (
          <Editor
            {...scope}
            initialKind={adding}
            close={() => {
              add(undefined)
              filter("all")
              setKind(undefined)
              setDraft("")
              setQuery("")
            }}
          />
        )
      )}
    </>
  )
}

function Results({
  client,
  projectId,
  kind,
  query,
  reset,
  view,
  workspace,
}: Space & {
  view: "all" | "active" | "pending" | "archive"
  kind?: Memory["kind"]
  query: string
  reset: () => void
}) {
  const [selected, select] = useState("")
  const list = useInfiniteQuery({
    queryKey: ["project", projectId, "list", query, kind, view],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ signal, pageParam }) =>
      (
        await memorySearch({
          client,
          signal,
          throwOnError: true,
          body: { projectId, query, kind, view, limit: size, after: pageParam },
        })
      ).data,
    getNextPageParam: (page) => (page.length < size ? undefined : page.at(-1)?.id),
  })
  const rows = list.data?.pages.flat() ?? []
  if (list.isError || list.isPending || list.isPaused)
    return <Feedback paused={list.isPaused} error={list.error} retry={() => list.refetch()} />
  if (!rows.length)
    return (
      <div className="grid justify-items-center gap-4 px-5 py-20 text-muted-foreground">
        <BookOpen size={32} />
        <p>{query || kind || view !== "all" ? "没有匹配的记忆" : "还没有记忆"}</p>
        {(query || kind || view !== "all") && (
          <Button type="button" variant="outline" onClick={reset}>
            清除筛选
          </Button>
        )}
      </div>
    )
  const active = rows.find((row) => row.id === selected) ?? rows[0]
  return (
    <div className="grid min-h-96 md:grid-cols-[minmax(17rem,35%)_1fr]">
      <section
        aria-label="检索结果"
        className="max-h-64 min-w-0 overflow-y-auto border-b p-2 md:max-h-[60vh] md:border-r md:border-b-0"
      >
        {rows.map((item) => {
          const Icon = icons[item.kind]
          return (
            <Button
              type="button"
              key={item.id}
              aria-pressed={active.id === item.id}
              variant={active.id === item.id ? "secondary" : "ghost"}
              onClick={() => select(item.id)}
              className="my-0.5 h-auto w-full flex-col items-stretch gap-2 p-4 text-left whitespace-normal focus-visible:ring-inset"
            >
              <span className="flex items-center gap-2">
                <Icon />
                <strong className="truncate font-semibold">{item.title}</strong>
              </span>
              <span className="line-clamp-2 text-sm leading-6 font-normal break-all text-muted-foreground">
                {item.content}
              </span>
              <span className="flex justify-between text-xs font-normal">
                <span>
                  {kinds[item.kind]} · v{item.version}
                </span>
                <span>{status(item)}</span>
              </span>
            </Button>
          )
        })}
        {list.hasNextPage && (
          <Button
            type="button"
            className="w-full"
            variant="ghost"
            disabled={list.isFetchingNextPage}
            onClick={() => list.fetchNextPage()}
          >
            加载更多
          </Button>
        )}
      </section>
      <Detail
        key={active.id + ":" + active.version}
        client={client}
        projectId={projectId}
        id={active.id}
        workspace={workspace}
      />
    </div>
  )
}

function Detail({ client, projectId, id, workspace }: Space & { id: string }) {
  const [action, setAction] = useState<"edit" | "forget">()
  const result = useQuery({
    queryKey: ["project", projectId, "memory", id],
    queryFn: async ({ signal }) =>
      (await memoryGet({ client, body: { projectId, id }, signal, throwOnError: true })).data,
  })
  if (result.isError || result.isPending || result.isPaused)
    return <Feedback error={result.error} paused={result.isPaused} retry={() => result.refetch()} />
  const item = result.data
  const props = { client, projectId, item, close: () => setAction(undefined) }
  return (
    <article className="min-w-0 space-y-6 p-5 break-words md:p-8" aria-label="记忆详情">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="rounded-md bg-secondary px-2 py-1 font-medium text-secondary-foreground">
            {kinds[item.kind]}
          </span>
          <span>版本 {item.version}</span>
          <span>·</span>
          <span>{formatDate(item.updatedAt)} 更新</span>
        </div>
        <h2 className="text-xl leading-snug font-semibold">{item.title}</h2>
      </header>
      <div className="min-h-24 text-[15px] leading-8 whitespace-pre-wrap">{item.content}</div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-3 border-t pt-5 text-sm">
        <dt className="flex items-center gap-2 text-muted-foreground">
          <LockKeyhole size={15} />
          范围
        </dt>
        <dd>
          {layers[item.layer ?? "project"]} · {status(item)}
        </dd>
        <dt className="text-muted-foreground">来源</dt>
        <dd>{item.source ?? "未标注"}</dd>
        <dt className="text-muted-foreground">有效期</dt>
        <dd>{formatDate(item.expiresAt)}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        {(canEdit(item) ||
          item.state === "pending" ||
          item.state === "handoff" ||
          (item.expired && item.state === "active")) && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAction("edit")}>
            <Pencil />
            编辑
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          className="text-destructive"
          size="sm"
          onClick={() => setAction("forget")}
        >
          <Trash2 />
          {item.state === "pending" ? "拒绝候选" : "遗忘"}
        </Button>
      </div>
      <Review {...props} workspace={workspace} />
      {action === "edit" && <Editor {...props} />}
      {action === "forget" && <Forget {...props} />}
    </article>
  )
}
