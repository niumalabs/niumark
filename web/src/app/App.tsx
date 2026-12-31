import { useEffect, useState } from "react"
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query"
import { Button, Input, NativeSelect, Dialog } from "@niumalabs/ui"
import {
  Plus,
  FolderSync,
  Waypoints,
  ScrollText,
  MessagesSquare,
  BookOpen,
  Layers,
  LogOut,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
} from "lucide-react"
import { projectCreate, sessionEnd, workspaceList } from "@/api/generated"
import type { Client } from "@/api/generated/client"
import { session } from "@/api/session"
import { Feedback } from "@/shared/Feedback"
import { Library } from "@/features/library"
import { Task } from "@/features/task"
import { Settings, Audit } from "@/features/connections"
import { Backup } from "@/features/backup"
import { Grants } from "@/features/grants"

const local = Boolean(document.querySelector('meta[name="niumark-local"]'))
const requested = new URLSearchParams(location.search).get("project")
function Brand() {
  return (
    <div className="flex items-center gap-2 font-semibold tracking-tight">
      <span className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground">
        <Layers size={21} />
      </span>
      <span>牛马知微</span>
      <span className="hidden text-sm text-primary md:inline">NiuMark</span>
    </div>
  )
}
function initialKey() {
  if (!local) return ""
  const ticket = location.hash.slice(1) || sessionStorage.getItem("ticket")
  if (location.hash) history.replaceState(null, "", location.pathname + location.search)
  if (ticket?.startsWith("owner_")) sessionStorage.setItem("ticket", ticket)
  return ticket?.startsWith("owner_") ? ticket : ""
}
export function App() {
  const [expired, setExpired] = useState(false)
  const [key, setKey] = useState(initialKey)
  function close() {
    if (local) sessionStorage.removeItem("ticket")
    setKey("")
    setExpired(true)
  }
  if (!key && local)
    return (
      <main className="mx-auto grid max-w-md gap-4 p-8">
        <Brand />
        <h1>会话已结束</h1>
        {window.niumarkDesktop ? (
          <Button onClick={() => window.ipc?.postMessage("refresh")}>重新进入工作区</Button>
        ) : (
          <p>请从桌面应用或终端重新打开本机链接。</p>
        )}
      </main>
    )
  if (!key)
    return (
      <main className="grid min-h-dvh place-items-center px-4">
        <form
          className="w-full max-w-sm space-y-5 rounded-xl border bg-card p-7 shadow-xs"
          onSubmit={(event) => {
            event.preventDefault()
            const value = String(new FormData(event.currentTarget).get("ticket")).trim()
            if (value.startsWith("owner_") || value.startsWith("nm_")) {
              setExpired(true)
              return
            }
            if (value) {
              setExpired(false)
              setKey(value)
            }
          }}
        >
          <Brand />
          <h1 className="text-xl font-semibold">进入记忆审阅</h1>
          {expired && (
            <p role="alert" className="text-sm text-muted-foreground">
              会话已结束或凭据无效，请重新登录。
            </p>
          )}
          <label className="block space-y-2 text-sm">
            管理会话凭据
            <Input type="password" name="ticket" autoComplete="off" maxLength={256} required />
          </label>
          <Button className="w-full" type="submit">
            进入工作区
          </Button>
        </form>
      </main>
    )
  return <Identity ticket={key} close={close} />
}

function Identity({ ticket, close }: { ticket: string; close: () => void }) {
  const [cache] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, gcTime: 0 },
          mutations: { retry: false, networkMode: "always" },
        },
      }),
  )
  const [client] = useState(() => session(ticket, close))
  useEffect(() => () => cache.clear(), [cache])
  return (
    <QueryClientProvider client={cache}>
      <Workspace client={client} close={close} />
    </QueryClientProvider>
  )
}

function Workspace({ client, close }: { client: Client; close: () => void }) {
  const cache = useQueryClient()
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches)
  const [selected, select] = useState(requested)
  const [tab, navigate] = useState("library")
  const [create, setCreate] = useState(false)
  const [projectName, setProjectName] = useState("")
  const [failure, fail] = useState("")
  const [busy, setBusy] = useState(false)
  const tabs = [
    ["library", "记忆审阅", BookOpen],
    ["task", "任务接续", MessagesSquare],
    ["grants", "渠道授权", ShieldCheck],
    ["connections", "项目接入", Waypoints],
    ["audit", "访问审计", ScrollText],
    ["backup", "备份恢复", FolderSync],
  ] as const
  const ws = useQuery({
    queryKey: ["workspace"],
    queryFn: async ({ signal }) =>
      (await workspaceList({ client, signal, body: {}, throwOnError: true })).data,
  })
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark)
    return () => document.documentElement.classList.remove("dark")
  }, [dark])
  const expiresAt = ws.data?.sessionExpiresAt
  useEffect(() => {
    if (local && window.niumarkDesktop && expiresAt) window.ipc?.postMessage("ready")
  }, [expiresAt])
  useEffect(() => {
    if (!expiresAt) return
    const timeout = setTimeout(close, Math.max(0, Date.parse(expiresAt) - Date.now()))
    return () => clearTimeout(timeout)
  }, [expiresAt, close])
  const project = ws.data?.projects.find((p) => p.id === selected) ?? ws.data?.projects[0]
  function switchProject(id: string) {
    void cache.cancelQueries({ queryKey: ["project"] })
    cache.removeQueries({ queryKey: ["project"] })
    select(id)
    navigate("library")
    history.replaceState(null, "", location.pathname + "?project=" + encodeURIComponent(id))
  }
  return (
    <>
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-3 sm:gap-4 sm:px-8">
          <Brand />
          {project && (
            <NativeSelect
              aria-label="当前项目"
              className="order-last w-full sm:order-none sm:w-auto sm:max-w-60"
              value={project.id}
              onChange={(e) => switchProject(e.target.value)}
            >
              {ws.data!.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          )}
          <div className="ml-auto flex items-center gap-1">
            <Button
              size="sm"
              variant="outline"
              disabled={!ws.data}
              onClick={() => {
                fail("")
                setCreate(true)
              }}
            >
              <Plus />
              新建项目
            </Button>
            <Button
              size="icon"
              variant="ghost"
              type="button"
              aria-label={dark ? "切换浅色" : "切换深色"}
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun /> : <Moon />}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              type="button"
              aria-label="退出"
              onClick={() => {
                close()
                void sessionEnd({ client, body: {} })
              }}
            >
              <LogOut />
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-8 sm:py-9">
        {ws.isError || ws.isPending || ws.isPaused ? (
          <Feedback error={ws.error} paused={ws.isPaused} retry={() => ws.refetch()} />
        ) : (
          <>
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <nav className="flex flex-wrap items-center gap-1" aria-label="项目工作台">
                {tabs.map(([id, label, Icon]) => (
                  <Button
                    key={id}
                    variant={tab === id ? "secondary" : "ghost"}
                    className="px-2 sm:px-3"
                    size="sm"
                    disabled={!project && id !== "backup"}
                    aria-pressed={tab === id}
                    onClick={() => navigate(id)}
                  >
                    <Icon />
                    {label}
                  </Button>
                ))}
              </nav>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="size-1.5 rounded-full bg-primary" />
                {local ? (ws.data.demo ? "演示工作区" : "本机加密库") : "PostgreSQL 工作区"}
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="刷新"
                  onClick={() => cache.invalidateQueries()}
                >
                  <RefreshCw />
                </Button>
              </div>
            </div>
            <div key={(project?.id ?? "empty") + tab}>
              {tab === "backup" ? (
                <Backup
                  client={client}
                  projectId={project?.id ?? ""}
                  local={local}
                  select={switchProject}
                />
              ) : !project ? (
                <section className="space-y-5 rounded-xl border bg-card p-10 text-center">
                  <h1 className="text-xl font-semibold">开始整理第一份项目记忆</h1>
                  <p className="text-sm text-muted-foreground">
                    新建项目，或从 JSON 和加密备份恢复。每个项目单独授权。
                  </p>
                  <Button onClick={() => setCreate(true)}>创建第一个项目</Button>
                </section>
              ) : tab === "library" ? (
                <Library client={client} projectId={project.id} workspace={ws.data} />
              ) : tab === "grants" ? (
                <Grants
                  client={client}
                  projectId={project.id}
                  name={project.name}
                  workspace={ws.data}
                />
              ) : tab === "connections" ? (
                <Settings client={client} projectId={project.id} workspace={ws.data} />
              ) : tab === "audit" ? (
                <Audit client={client} projectId={project.id} />
              ) : (
                <Task client={client} projectId={project.id} workspace={ws.data} />
              )}
            </div>
            {create && (
              <Dialog
                title="新建项目"
                confirm="创建项目"
                busy={busy}
                onClose={() => {
                  setCreate(false)
                  setProjectName("")
                }}
                onConfirm={async () => {
                  setBusy(true)
                  try {
                    const result = await projectCreate({
                      client,
                      body: { name: projectName.trim() },
                      throwOnError: true,
                    })
                    await ws.refetch()
                    switchProject(result.data.id)
                    setProjectName("")
                    setCreate(false)
                  } catch (e) {
                    fail((e as Error).message)
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                <label className="grid gap-2 text-sm">
                  项目名称
                  <Input
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    maxLength={64}
                    required
                  />
                </label>
                <p className="text-sm text-muted-foreground">
                  新项目默认独立，不继承其他项目的记忆和渠道授权。
                </p>
                {failure && <p role="alert">{failure}</p>}
              </Dialog>
            )}
          </>
        )}
      </main>
    </>
  )
}
