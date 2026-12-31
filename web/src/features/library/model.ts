import type { Memory } from "@/api/generated"

import { kinds } from "@/shared/kinds"
export { kinds }
export const choices = [
  { id: "", label: "全部" },
  ...Object.entries(kinds).map(([id, label]) => ({ id, label })),
]
export function status(item: Memory) {
  if (item.expired) return "已过期"
  if (item.state === "pending") return "待确认"
  if (item.state === "superseded") return "已合并"
  if (item.visibility === "external") return "允许授权外发"
  return "仅内部"
}
export function canEdit(item: Memory) {
  return (
    item.state === "active" && !item.expired && item.kind !== "handoff" && Boolean(item.visibility)
  )
}
