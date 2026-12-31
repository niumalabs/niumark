import { useEffect, useId, useRef, type ReactNode } from "react"
import { Button } from "./ui/button"

export function Dialog({
  title,
  children,
  confirm,
  onConfirm,
  onClose,
  busy,
  destructive = false,
}: {
  title: string
  children: ReactNode
  confirm: string
  onConfirm: () => void
  onClose: () => void
  busy: boolean
  destructive?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) onClose()
      }}
      className="m-auto w-[min(94vw,30rem)] max-h-[90dvh] rounded-xl border bg-card p-6 text-foreground shadow-xl backdrop:bg-black/40"
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy) onConfirm()
        }}
      >
        <h2 id={heading} className="text-lg font-semibold">
          {title}
        </h2>
        {children}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={busy}>
            {busy ? "处理中…" : confirm}
          </Button>
        </div>
      </form>
    </dialog>
  )
}
