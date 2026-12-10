import { unitSystemOf, type FieldDef, type ModelState } from '@permitzip/bim-kernel'
import { formatter, PROFILE_METRIC_MM, PROFILE_US_FEET_INCHES, qty, type Kind } from '@permitzip/bim-units'

/** A computed quantity in the Selection panel, in the units the model is shown in (`settings.unitSystem`). */
export function computedQuantityText(model: Pick<ModelState, 'settings'>, kind: Kind, raw: number, unit?: FieldDef['unit']): string {
  const si = unit ? qty(kind, raw, unit) : raw
  if (unitSystemOf(model) === 'metric') return formatter(kind, PROFILE_METRIC_MM)(si)
  const override = unit === 'in' ? { unit, precision: { kind: 'decimals' as const, digits: 2 } } : undefined
  return formatter(kind, PROFILE_US_FEET_INCHES, override)(si)
}
