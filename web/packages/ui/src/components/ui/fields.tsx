// Adapted from the shadcn/ui field styles. See LICENSE-shadcn.txt.
import type { ComponentProps } from "react"
import { cn } from "../../lib/utils"

const field =
  "min-w-0 rounded-md border bg-card px-3 text-sm text-foreground shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35 disabled:opacity-50"
export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input data-slot="input" className={cn(field, "h-10 w-full", className)} {...props} />
}
export function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      className={cn(field, "h-9 max-w-full pr-7", className)}
      {...props}
    />
  )
}
export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(field, "w-full min-h-32 py-2", className)}
      {...props}
    />
  )
}
