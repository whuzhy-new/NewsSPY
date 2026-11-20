import type { LucideIcon } from 'lucide-react'

type Choice<Value extends string> = {
  value: Value; label: string; Icon?: LucideIcon; accessibleLabel?: string; title?: string; disabled?: boolean
}

export default function ChoiceGroup<Value extends string>({ label, value, options, onChange, className }: {
  label: string; value: Value; options: readonly Choice<Value>[]; onChange: (value: Value) => void; className: string
}) {
  return <div className={className} role="group" aria-label={label}>
    {options.map(({ value: choice, label, Icon, accessibleLabel, title, disabled }) =>
      <button key={choice} type="button" aria-pressed={choice === value} aria-label={accessibleLabel}
        title={title} disabled={disabled} onClick={() => onChange(choice)}>
        {Icon && <Icon size={16} aria-hidden="true" />}{label}
      </button>)}
  </div>
}
