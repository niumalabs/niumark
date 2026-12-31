import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Button, Dialog, FilterBar } from "@niumalabs/ui"
import { ShieldCheck, ShieldOff } from "lucide-react"
import { grantRevoke, type Grant } from "@/api/generated"
import { formatDate } from "@/api/session"
import { Issue } from "./Issue"
import { type Space, useGrants } from "@/shared/Workspace"
import { Feedback } from "@/shared/Feedback"

const choices = [
  { id: "active", label: "有效" },
  { id: "inactive", label: "已失效" },
  { id: "all", label: "全部" },
]
export function Grants({ client, projectId, name, workspace }: Space & { name: string }) {
  const cache = useQueryClient()
  const [filter, pick] = useState("active")
  const [target, confirm] = useState<Grant>()
  const queryKey = ["project", projectId, "grants"]
  const list = useGrants({ client, projectId })
  const revoke = useMutation({
    mutationFn: (id: string) =>
      grantRevoke({ client, body: { projectId, id }, throwOnError: true }),
    onSuccess: async () => {
      confirm(undefined)
      await cache.invalidateQueries({ queryKey })
    },
  })
  if (list.isError || list.isPending || list.isPaused)
    return <Feedback error={list.error} paused={list.isPaused} retry={() => list.refetch()} />
  const items = list.data.filter(
    (row) => filter === "all" || (filter === "active") === (!row.revokedAt && !row.expired),
  )
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">渠道授权</h1>
        <Issue client={client} projectId={projectId} workspace={workspace} />
        <FilterBar label="按授权状态筛选" choices={choices} value={filter} onChange={pick} />
      </div>
      <ul aria-label="授权列表" className="divide-y rounded-xl border bg-card shadow-xs">
        {!items.length && (
          <li className="p-12 text-center text-sm text-muted-foreground">
            当前没有符合条件的授权。
          </li>
        )}
        {items.map((row) => {
          const active = !row.expired && !row.revokedAt
          const Icon = active ? ShieldCheck : ShieldOff
          return (
            <li key={row.id} className="flex flex-wrap items-center gap-4 p-5 sm:p-6">
              <span className="grid size-10 place-items-center rounded-xl bg-secondary text-secondary-foreground">
                <Icon size={20} />
              </span>
              <div className="min-w-0 flex-1 basis-56 space-y-2 break-words">
                <h2 className="font-semibold">
                  {row.agent} · {row.model}
                </h2>
                <p className="text-sm">
                  {row.origin && <>{row.origin} · </>}
                  {row.channel} · {row.trust === "external" ? "外部" : "内部"} ·{" "}
                  {row.access === "read" ? "只读" : "可提交候选"}
                </p>
                <p className="text-xs leading-5 text-muted-foreground">
                  最近读取 {row.lastLoad ? formatDate(row.lastLoad) : "暂无记录"} / 有效期
                  {formatDate(row.expiresAt)}
                </p>
              </div>
              {active ? (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => {
                    revoke.reset()
                    confirm(row)
                  }}
                >
                  撤销授权
                </Button>
              ) : (
                <span className="text-sm text-muted-foreground">
                  {row.revokedAt ? "已撤销" : "已过期"}
                </span>
              )}
            </li>
          )
        })}
      </ul>
      {target && (
        <Dialog
          title="撤销这项授权？"
          destructive
          confirm="确认撤销"
          busy={revoke.isPending}
          onClose={() => confirm(undefined)}
          onConfirm={() => revoke.mutate(target.id)}
        >
          <p className="break-words">
            {name} · {target.agent} · {target.model} · {target.channel}
          </p>
          <p className="text-sm leading-6 text-muted-foreground">
            原凭据将无法再次读取本项目。已发送的内容无法收回。
          </p>
          {revoke.isError && <p role="alert">{revoke.error.message}</p>}
        </Dialog>
      )}
    </>
  )
}
