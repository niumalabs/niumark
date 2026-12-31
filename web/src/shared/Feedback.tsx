import { Button } from "@niumalabs/ui"

export function Feedback({
  error,
  paused = false,
  retry,
}: {
  error: Error | null
  paused?: boolean
  retry: () => void
}) {
  if (!error && !paused)
    return (
      <p role="status" className="p-8 text-muted-foreground">
        正在读取…
      </p>
    )
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 p-6 text-sm">
      {paused ? "当前离线，恢复联网后重试" : error?.message}
      <Button type="button" variant="outline" size="sm" onClick={retry}>
        重试
      </Button>
    </div>
  )
}
