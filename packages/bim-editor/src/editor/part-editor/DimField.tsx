'use client'

import { useState } from 'react'
import { Link2 } from 'lucide-react'
import { parseFormula, type Dim, type ParamDef } from '@permitzip/bim-kernel'
import { Field, FieldDescription, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { MM_PER_IN, dimText } from './draft'

/** Text to a dimension: a number is inches, a parameter's name binds to it, anything else is a formula. */
export function parseDim(text: string, params: readonly ParamDef[], unit: 'in' | 'deg' | 'number' = 'in'): { dim: Dim } | { error: string } {
  const t = text.trim()
  if (t === '') return { error: 'Give a number, a parameter name or a formula' }
  if (/^-?\d+(\.\d+)?$/.test(t)) return { dim: unit === 'in' ? Math.round(Number(t) * MM_PER_IN * 1000) / 1000 : Number(t) }
  const param = params.find((p) => p.name === t)
  if (param) return { dim: { param: param.name } }
  try {
    parseFormula(t)
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Not a formula' }
  }
  const known = new Set(params.map((p) => p.name))
  const unknown = t.match(/[a-z_][a-z0-9_]*/gi)?.filter((w) => !known.has(w) && !['in', 'ft', 'mm', 'if', 'min', 'max', 'abs', 'sqrt', 'round', 'floor', 'ceil', 'sin', 'cos', 'tan', 'and', 'or', 'not', 'true', 'false'].includes(w))
  if (unknown && unknown.length > 0) return { error: `${unknown[0]} is not a parameter` }
  return { dim: { formula: t } }
}

interface Props {
  id: string
  label: string
  value: Dim
  params: readonly ParamDef[]
  unit?: 'in' | 'deg' | 'number'
  onChange: (dim: Dim) => void
  disabled?: boolean
}

export function DimField({ id, label, value, params, unit = 'in', onChange, disabled }: Props) {
  const shown = unit === 'in' ? dimText(value) : typeof value === 'number' ? String(value) :
    'formula' in value ? value.formula : [(value.scale ?? 1) === 1 ? '' : value.scale + ' * ', value.param, value.add ? ' + '+value.add : ''].join('')
  const [text, setText] = useState(shown)
  const [lastShown, setLastShown] = useState(shown)
  const [error, setError] = useState<string | null>(null)
  // The value changed elsewhere (undo, another field): show it.
  if (lastShown !== shown) {
    setLastShown(shown)
    setText(shown)
  }
  const options = params.filter(p => p.kind === (unit === 'in' ? 'length' : unit === 'deg' ? 'angle' : 'number'))
  const linked = typeof value !== 'number' && 'param' in value && !value.add && (value.scale ?? 1) === 1
    ? options.find(p => p.name === value.param) : undefined
  const commit = () => {
    // The readable text of a scaled or offset link isn't its stored formula.
    // Leaving it untouched must preserve the original dimension exactly.
    if (text === shown) { setError(null); return }
    const r = parseDim(text, params, unit)
    if ('error' in r) {
      setError(r.error)
      return
    }
    setError(null)
    // Leaving the field without a change (e.g. clicking Undo) must not add a step to undo.
    if (JSON.stringify(r.dim) !== JSON.stringify(value)) onChange(r.dim)
  }
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex min-w-0 items-center gap-1">
        <Input
          className="min-w-0 flex-1"
          id={id}
          value={text}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
          }}
        />
        {!!options.length && <span className="relative flex h-9 shrink-0 items-center gap-1 rounded-md border px-2 text-xs focus-within:ring-2 focus-within:ring-ring">
          <Link2 className="size-3.5" />{linked ? 'Linked' : 'Link'}
          <select aria-label={'Link ' + label + ' to parameter'} title={linked ? 'Linked to ' + linked.label : 'Use a parameter'}
            disabled={disabled} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
            value={linked?.name ?? ''} onChange={e => {
              const param = e.target.value
              if (!param) return
              setError(null)
              setText(param)
              onChange({ param })
            }}>
            <option value="" disabled>Use a parameter</option>
            {options.map(p => <option value={p.name} key={p.name}>{p.label}</option>)}
          </select>
        </span>}
      </div>
      <FieldDescription className={error ? 'text-danger-600' : undefined} role={error ? 'alert' : undefined}>
        {error ?? (linked ? 'Follows ' + linked.label + '. Enter a number to unlink.' : unit === 'in' ? 'Inches or a formula' : unit === 'deg' ? 'Degrees or a formula' : 'Number or a formula')}
      </FieldDescription>
    </Field>
  )
}
