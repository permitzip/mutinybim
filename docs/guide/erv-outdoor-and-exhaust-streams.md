# Reading outdoor air and exhaust separately for one ERV

An energy recovery ventilator (ERV) moves **two separate airstreams** across its
heat-recovery core: an **outdoor air (OA)** stream entering the building and an
**exhaust air (EA)** stream leaving the building. Even though both streams pass
through one piece of equipment, they must be read and accounted for separately —
never collapsed into a single equipment airflow.

This worked note sits alongside the
[calculation reference](../reference/calcs.md) (see `mech.ventilation_outdoor_air`,
`mech.pressurization`, and `mech.psychrometric_erv`) using a synthetic ERV (not a
real project or control sequence).

## Two-stream schematic

![Synthetic ERV schematic showing +1,000 CFM outdoor air entering and 1,200 CFM exhaust air leaving, with a two-stream difference of -200 CFM](images/erv-outdoor-and-exhaust-streams.svg)

```text
  OUTDOORS                       ERV-1                      BUILDING SIDE
  ──────────  +1,000 CFM (OA) ───► ┌──────────┐ ───► +1,000 CFM (Supply OA)
                                   │ Recovery │
  ◄─────────  −1,200 CFM (EA) ◄─── │   Core   │ ◄───  1,200 CFM (Exhaust)
                                   └──────────┘

  Two-stream difference (ERV-1 alone):
    Outdoor air − Exhaust = 1,000 CFM − 1,200 CFM = −200 CFM (−94.4 L/s)
```

## Worked two-stream table

| Stream on `ERV-1` | Direction relative to building | Signed flow (CFM) | SI equivalent (L/s) | What it represents |
| --- | --- | --- | --- | --- |
| Outdoor air (OA) | In (outdoors → building) | **`+1,000 CFM`** | `+471.9 L/s` | Ventilation air introduced by `ERV-1` |
| Exhaust air (EA) | Out (building → outdoors) | **`−1,200 CFM`** | `−566.3 L/s` | Air removed from the building by `ERV-1` |
| **Net (OA − EA) for these two streams** | **Net outflow on `ERV-1` alone** | **`−200 CFM`** | **`−94.4 L/s`** | **Arithmetic stream difference only** |

## Worked calculation

Using the standard sign convention of `mech.pressurization`
(`net = Σ makeup air + Σ outdoor air − Σ exhaust`, positive into the building,
negative out of the building):

$$\text{Net}_{\text{ERV-1}} = \text{Outdoor air} - \text{Exhaust air} = 1{,}000\text{ CFM} - 1{,}200\text{ CFM} = \mathbf{-200\text{ CFM}}$$

Why you must keep the two numbers separate instead of quoting one equipment flow:

- Calling `ERV-1` a `"1,000 CFM unit"` omits `200 CFM` of exhaust leaving the
  building.
- Calling `ERV-1` a `"1,200 CFM unit"` overstates the outdoor ventilation air
  supplied to zones by `200 CFM`.
- Adding them together (`2,200 CFM`) mixes two opposite air paths and is
  neither ventilation air nor exhaust air.
- Note that `mech.psychrometric_erv` in [`docs/reference/calcs.md`](../reference/calcs.md)
  evaluates a **balanced-flow** core (`l_per_s`); when outdoor air and exhaust
  flows are unequal, a single balanced airflow input cannot represent both
  streams at once.

## What `−200 CFM` does not prove

A two-stream difference of **`−200 CFM`** for one ERV is **neither a pressure
measurement nor proof of whole-building balance**:

1. **Not a pressure measurement:** Differential pressure across an exterior
   envelope (`Pa` or `in. w.c.`) depends on envelope airtightness (leakage
   area), interior partitions, transfer openings, wind, and stack effect. A
   `−200 CFM` flow difference alone cannot tell you the actual static pressure
   in Pascals or inches of water column.
2. **Not proof of whole-building air balance:** One ERV is only two streams in
   a larger system. Whole-building net airflow (evaluated in
   `mech.pressurization`) must include **every** active intake and exhaust
   path — rooftop units, makeup air units, restroom/kitchen/general exhaust
   fans, relief dampers, and envelope leakage. For example, if another unit in
   the same building introduces `+500 CFM` of outdoor or makeup air while no
   other exhaust fans run, the building's modeled net airflow would be
   `+300 CFM`, even though `ERV-1` alone reads `−200 CFM`.

> **Scope note:** Documentation-only worked example on a synthetic ERV. It does
> not change equipment sizing, control logic, pressurization rules, or thermal
> simulation.
