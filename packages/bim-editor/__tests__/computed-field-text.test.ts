import { DEFAULT_SETTINGS } from '@permitzip/bim-kernel'
import { computedQuantityText } from '../src/editor/computed-field-text'

const imperial = { settings: { ...DEFAULT_SETTINGS, unitSystem: 'imperial' as const } }
const metric = { settings: { ...DEFAULT_SETTINGS, unitSystem: 'metric' as const } }

describe('Selection panel lengths follow the model units', () => {
  it('shows one wall length in feet and inches, then in mm, from the same value', () => {
    const lengthSi = 3.048
    expect(computedQuantityText(imperial, 'length', lengthSi)).toBe(`10'-0"`)
    expect(computedQuantityText(metric, 'length', lengthSi)).toBe('3 048 mm')
    expect(computedQuantityText(imperial, 'length', lengthSi)).toBe(`10'-0"`)
  })

  it('leaves other quantities, such as force, on their existing units', () => {
    const forceSi = 4448.2216
    expect(computedQuantityText(metric, 'force', forceSi)).toBe(computedQuantityText(imperial, 'force', forceSi))
  })
})
