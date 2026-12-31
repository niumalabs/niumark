import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { grantList, projectSettings, type Workspace } from "@/api/generated"
import type { Scope } from "@/api/session"
export type Space = Scope & { workspace: Workspace }
declare global {
  interface Window {
    niumarkDesktop?: boolean
    ipc?: { postMessage: (s: string) => void }
  }
}
export function useSettings({ client, projectId }: Scope) {
  return useQuery({
    queryKey: ["project", projectId, "settings"],
    queryFn: async ({ signal }) =>
      (await projectSettings({ client, signal, throwOnError: true, body: { projectId } })).data,
  })
}
export function useGrants({ client, projectId }: Scope) {
  return useQuery({
    queryKey: ["project", projectId, "grants"],
    queryFn: async ({ signal }) =>
      (await grantList({ client, signal, throwOnError: true, body: { projectId } })).data,
  })
}
export function useSave<T>({ projectId }: Scope, run: () => Promise<T>, done?: (value: T) => void) {
  const cache = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: async (value) => {
      done?.(value)
      await cache.invalidateQueries({ queryKey: ["project", projectId] })
    },
  })
}
export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-4 rounded-xl border bg-card p-5 text-sm leading-6 break-words shadow-xs sm:p-6">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  )
}
export function ErrorText({ error }: { error: Error | null }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error.message}
    </p>
  ) : null
}
export function localTime(iso?: string | null) {
  if (!iso) return ""
  const date = new Date(iso)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
