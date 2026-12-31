import { expect, test } from "vitest"
import type { Memory } from "@/api/generated"
import { status, canEdit } from "./model"

const item: Memory = {
  kind: "project",
  title: "决策",
  content: "仅限内部",
  state: "active",
  version: 1,
  id: "m1",
  updatedAt: "2026-01-01T01:00:00Z",
  expiresAt: null,
  visibility: "internal",
}
test("只允许编辑已生效的长期记忆", () => {
  expect(canEdit(item)).toBe(true)
  expect(canEdit({ ...item, expired: true })).toBe(false)
  expect(canEdit({ ...item, state: "pending" })).toBe(false)
  expect(canEdit({ ...item, kind: "handoff" })).toBe(false)
  expect(canEdit({ ...item, visibility: undefined })).toBe(false)
})
test("已过期、候选及合并状态不提示可外发", () => {
  const shared = { ...item, visibility: "external" } as const
  expect(status(shared)).toBe("允许授权外发")
  expect(status({ ...shared, expired: true })).toBe("已过期")
  expect(status({ ...shared, state: "pending" })).toBe("待确认")
  expect(status({ ...shared, state: "superseded" })).toBe("已合并")
})
