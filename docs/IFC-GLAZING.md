# Authored glazing in IFC4X3_ADD2

Glazing properties on a window or glazed door are stored and exchanged as
authored. A rating may live on a type or override that type on an individual
occurrence. MutinyBIM does not compute ratings, infer optical fractions from
one another, infer materials from labels, or add properties to empty openings.

| Property home | Meaning |
|---|---|
| [Pset_DoorWindowGlazingType](https://standards.buildingsmart.org/IFC/DEV/IFC4_3/HTML/lexical/Pset_DoorWindowGlazingType.html) | The glazing alone. Glass layer count, individual thicknesses, gas, colour, four construction flags, visible and solar properties, shading coefficient, SHGC, and seasonal U-values. |
| [Pset_WindowCommon](https://standards.buildingsmart.org/IFC/DEV/IFC4_3/HTML/lexical/Pset_WindowCommon.html) or [Pset_DoorCommon](https://standards.buildingsmart.org/IFC/DEV/IFC4_3/HTML/lexical/Pset_DoorCommon.html) | The whole opening. Overall thermal transmittance and the authored ratio of glass area to total opening area. |

Normalized fractions accept zero as an authored value, and authored boolean
false is distinct from absence. Thicknesses, layer counts, thermal ratings and
glazing area fractions must be positive to publish as standard fields. A
missing rating is not zero. A foreign value whose unit cannot be settled is
not copied, and a U-value unit must work out to W/(m²·K) from its parts, not
just carry the thermal transmittance label. For an explicitly asserted but
unusable occurrence field, the other independently authored values remain
available.

This is property exchange, not glass geometry generation, thermal or lighting
calculation, or an inference about what type of glass was specified.
