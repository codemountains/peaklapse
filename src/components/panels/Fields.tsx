import { X } from 'lucide-react'
import { useSimulation } from '../../stores/simulation'

interface RangeProps {
  label: string
  value: number
  max: number
  min?: number
  unit?: string
  step?: number
  change: (n: number) => void
}

export function Range({ label, value, max, min = 0, step = 1, unit = '', change }: RangeProps) {
  const display =
    value.toLocaleString('ja-JP', { minimumFractionDigits: step < 0.1 ? 2 : step < 1 ? 1 : 0 }) + unit
  return (
    <label className="range-row">
      {label}
      <input
        type="range"
        aria-label={label}
        aria-valuetext={display}
        value={value}
        max={max}
        min={min}
        step={step}
        onChange={(event) => change(event.target.valueAsNumber)}
      />
      <span>{display}</span>
    </label>
  )
}

interface ToggleProps {
  label: string
  field: 'labels' | 'terrainShadows' | 'cloudShadows' | 'wireframe'
  disabled?: boolean
}

export function Toggle({ label, field, disabled }: ToggleProps) {
  const checked = useSimulation((s) => s[field])
  return (
    <label className="toggle-row flex items-center justify-between">
      {label}
      <input
        type="checkbox"
        role="switch"
        checked={checked && !disabled}
        disabled={disabled}
        onChange={(e) => useSimulation.setState({ [field]: e.target.checked })}
      />
    </label>
  )
}

interface ChoiceProps<T extends string> {
  label: string
  choices: Record<T, string>
  selected: T
  change: (choice: T) => void
}

export function Choice<T extends string>({ label, choices, selected, change }: ChoiceProps<T>) {
  return (
    <div className="choice-row flex items-center justify-between" role="group" aria-label={label}>
      {label}
      <div className="grid grid-cols-3">
        {(Object.keys(choices) as T[]).map((item) => (
          <button type="button" key={item} aria-pressed={selected === item} onClick={() => change(item)}>
            {choices[item]}
          </button>
        ))}
      </div>
    </div>
  )
}

export function Close({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      aria-label="閉じる"
      onClick={onClose}
      className="close grid place-items-center"
    >
      <X size={17} />
    </button>
  )
}
