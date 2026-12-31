import { Button } from "./ui/button"

type Choice = { id: string; label: string }
type Props = {
  label: string
  choices: readonly Choice[]
  value: string
  onChange: (value: string) => void
}

export function FilterBar({ label, choices, value, onChange }: Props) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {choices.map(({ id, label: text }) => (
        <Button
          key={id}
          type="button"
          aria-pressed={value === id}
          size="sm"
          variant={value === id ? "default" : "ghost"}
          onClick={() => onChange(id)}
        >
          {text}
        </Button>
      ))}
    </div>
  )
}
