import { useState } from "react"
import { useQueryClient, useMutation } from "@tanstack/react-query"
import { Button, Dialog, Input } from "@niumalabs/ui"
import {
  backupCreate,
  backupExport,
  backupImport,
  backupRestore,
  projectExport,
  projectRestore,
  memoryImport,
  type Backup as Archive,
} from "@/api/generated"
import { type Scope, formatDate } from "@/api/session"
import { Panel, ErrorText, useSettings } from "@/shared/Workspace"
import { Feedback } from "@/shared/Feedback"

type Props = Scope & { local: boolean; select: (id: string) => void }
type Action = {
  kind: "md" | "json" | "nmk" | "snapshot" | "restore" | "import"
  name?: string
  file?: File
}
const titles = {
  md: "导出 Markdown",
  json: "导出 JSON",
  nmk: "导出加密备份",
  snapshot: "立即备份",
  restore: "恢复备份",
  import: "导入文件",
}
export function Backup(props: Props) {
  const [action, show] = useState<Action>()
  const [message, notice] = useState("")
  return (
    <>
      <h1 className="mb-5 text-2xl font-semibold">备份恢复</h1>
      <div className="grid items-start gap-5 md:grid-cols-2">
        <div className="grid min-w-0 gap-5">
          {props.projectId && (
            <Panel title="导出项目">
              <p className="text-muted-foreground">
                Markdown 仅含有效长期记忆。JSON
                和加密文件包含完整版本、候选和交接，不包含授权密钥。跨设备迁移建议选择加密文件。
              </p>
              <div className="flex flex-wrap gap-2">
                {(["nmk", "json", "md"] as const).map((kind) => (
                  <Button
                    key={kind}
                    variant={kind === "nmk" ? "default" : "outline"}
                    onClick={() => show({ kind })}
                  >
                    {titles[kind]}
                  </Button>
                ))}
              </div>
            </Panel>
          )}
          <Panel title="从文件导入">
            <p>
              JSON 和 .nmk 恢复到新项目。
              {props.projectId && "知微导出的 Markdown 将导入当前项目，等待确认。"}
            </p>
            <label className="grid gap-2">
              选择文件（上限 22 MiB）
              <Input
                type="file"
                accept={props.projectId ? ".md,.json,.nmk" : ".json,.nmk"}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ""
                  if (file) show({ kind: "import", file })
                }}
              />
            </label>
          </Panel>
          {message && (
            <p className="text-sm" role="status">
              {message}
            </p>
          )}
        </div>
        {props.projectId && <Snapshots {...props} show={show} />}
      </div>
      {action && (
        <Transfer
          {...props}
          action={action}
          close={() => show(undefined)}
          done={(message) => {
            notice(message)
            show(undefined)
          }}
        />
      )}
    </>
  )
}
function Snapshots(props: Props & { show: (a: Action) => void }) {
  const result = useSettings(props)
  if (!result.data || result.isError)
    return <Feedback error={result.error} paused={result.isPaused} retry={() => result.refetch()} />
  const { backupIssue, encrypted, files } = result.data
  return (
    <Panel title="项目快照">
      <p className="text-muted-foreground">
        {!encrypted
          ? "演示工作区未启用自动备份。"
          : props.local
            ? "快照由本机密钥加密，自动备份和手动快照合计保留最近 14 份。"
            : "服务器保留最近 14 份手动快照，恢复需要创建时的密码。"}
      </p>
      {backupIssue && <p role="alert">最近一次自动备份失败，请检查存储空间并重新备份。</p>}
      {encrypted && <Button onClick={() => props.show({ kind: "snapshot" })}>立即备份</Button>}
      {files.map((name) => (
        <div key={name} className="flex items-center justify-between gap-2 border-t pt-3">
          <span>
            {props.local
              ? formatDate(new Date(Number(name.slice(37, 50))).toISOString())
              : name.slice(0, 15)}{" "}
            · {name.slice(-12, -4)}
          </span>
          <Button variant="outline" size="sm" onClick={() => props.show({ kind: "restore", name })}>
            恢复到新项目
          </Button>
        </div>
      ))}
    </Panel>
  )
}
function Transfer({
  projectId,
  client,
  local,
  select,
  action,
  done,
  close,
}: Props & { action: Action; close: () => void; done: (s: string) => void }) {
  const cache = useQueryClient()
  const { kind, file } = action
  const ext = file?.name.split(".").at(-1)?.toLowerCase()
  const create = kind === "restore" || (kind === "import" && ext !== "md")
  const passwordNeeded =
    kind === "nmk" || ext === "nmk" || (!local && (kind === "restore" || kind === "snapshot"))
  const [name, setName] = useState("")
  const [password, pass] = useState("")
  const [repeat, check] = useState("")
  const transfer = useMutation({
    mutationFn: async () => {
      const opts = { client, throwOnError: true } as const
      const body = { projectId, password: passwordNeeded ? password : undefined }
      if (kind === "md" || kind === "json") {
        const { data } = await projectExport({
          ...opts,
          body: { projectId, format: kind === "md" ? "markdown" : "json" },
        })
        download(
          kind,
          base64(
            new TextEncoder().encode(
              "markdown" in data ? data.markdown : JSON.stringify(data, null, 2),
            ),
          ),
        )
        return "已请求保存导出文件。"
      }
      if (kind === "nmk" || kind === "snapshot") {
        if (passwordNeeded && password !== repeat) throw new Error("两次密码不一致")
        if (kind === "snapshot") {
          await backupCreate({ ...opts, body })
          return "快照已创建。"
        }
        const result = await backupExport({ ...opts, body: { projectId, password } })
        download("nmk", result.data.data)
        return "已请求保存加密文件。"
      }
      if (kind === "restore" && action.name)
        return (await backupRestore({ ...opts, body: { ...body, name, file: action.name } })).data
      if (!file || file.size > 22 * 1024 * 1024) throw new Error("请选择 22 MiB 以内的备份文件")
      if (ext === "md" && projectId) {
        const { data } = await memoryImport({
          ...opts,
          body: { projectId, markdown: await file.text() },
        })
        return "已导入 " + data.count + " 条候选，请在记忆库确认。"
      }
      if (ext === "json") {
        let backup: Archive
        try {
          backup = JSON.parse(await file.text())
        } catch {
          throw new Error("请核对 JSON 格式")
        }
        return (await projectRestore({ ...opts, body: { name, backup } })).data
      }
      if (ext === "nmk")
        return (
          await backupImport({
            ...opts,
            body: { name, password, data: base64(new Uint8Array(await file.arrayBuffer())) },
          })
        ).data
      throw new Error("请选择知微导出的文件")
    },
    onSuccess: async (result) => {
      if (typeof result === "string") {
        await cache.invalidateQueries({ queryKey: ["project", projectId] })
        done(result)
      } else {
        await cache.invalidateQueries({ queryKey: ["workspace"] })
        close()
        select(result.id)
      }
    },
  })
  return (
    <Dialog
      title={titles[kind]}
      confirm={create ? "恢复到新项目" : "确认" + titles[kind]}
      onClose={close}
      onConfirm={() => transfer.mutate()}
      busy={transfer.isPending}
    >
      {file && <p className="break-all">{file.name}</p>}
      {(kind === "md" || kind === "json") && <p>文件包含未加密的项目资料，请存放在受控位置。</p>}
      {create && (
        <label className="grid gap-2 text-sm">
          新项目名称
          <Input required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      {passwordNeeded && (
        <>
          <label className="grid gap-2 text-sm">
            备份密码（至少 12 位）
            <Input
              type="password"
              autoComplete="off"
              minLength={12}
              maxLength={512}
              required
              value={password}
              onChange={(e) => pass(e.target.value)}
            />
          </label>
          {!create && (
            <label className="grid gap-2 text-sm">
              再次输入密码
              <Input
                type="password"
                autoComplete="off"
                required
                value={repeat}
                onChange={(e) => check(e.target.value)}
              />
            </label>
          )}
        </>
      )}
      <ErrorText error={transfer.error} />
    </Dialog>
  )
}

function base64(bytes: Uint8Array) {
  let text = ""
  for (let i = 0; i < bytes.length; i += 16384)
    text += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(text)
}
function download(format: string, b64: string) {
  if (window.niumarkDesktop) {
    window.ipc!.postMessage(JSON.stringify({ op: "save", format, data: b64 }))
    return
  }
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]))
  a.download = "NiuMark." + format
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
