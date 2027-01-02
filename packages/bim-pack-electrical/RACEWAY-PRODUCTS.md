# Raceway products from a drawing

Use `racewayProductDefinition(record)` from `@permitzip/bim-pack-electrical` to turn one documented power raceway product into a project part type. Select a product by assigning its own stable type ID and saving it to the project library. You can then place it with the ordinary part tools. This API accepts records from a host or project catalog. It does not bundle a manufacturer catalog.

```ts
import { racewayProductDefinition, type RacewayProduct } from "@permitzip/bim-pack-electrical";
import type { Command } from "@permitzip/bim-kernel";

function saveProduct(typeId: string, record: RacewayProduct): Command {
  const definition = racewayProductDefinition(record);
  return { type: "save_part_types", types: [{ typeId, definition }] };
}
```

Use a different ID for a product with different dimensions. Use the manufacturer's drawing for each measurement. The code checks that the fields are present and geometrically consistent. A reference alone does not establish the manufacturer's claims or a listing.

## Read the drawing

All records require `maker`, `catalog`, `source` (file with revision and page, or URL), `conduitType`, `tradeInches`, `outsideDiameterMm` and `internalAreaMm2`. The last two fields describe the connected raceway section. Use actual millimetres and square millimetres. The trade size in inches selects the connection. A 3/4-inch trade connector stores 19.05 mm for matching even when the actual diameter differs. The supported nominal combinations follow [the routing table](src/conduit/products.ts). Cable assemblies are excluded. One record covers one connection material and size.

The part keeps its documented diameter and bore area. Connections match material and trade size. A body hub must contain the supplied outside diameter and any known standard outside diameter from the routing table. An IMC clearance bound or a nominal size only approximates the run geometry. Neither proves physical fit. Verify the hub, bore and sweep dimensions from the drawing.

### Bodies

Read the body facing the access cover (+Z), with its straight hub at the top (+Y). Right is +X. Enter bare enclosure `widthMm`, `lengthMm` (top to bottom), `depthMm` and the `hubs` array. Each hub needs its `face`, `diameterMm`, `projectionMm` beyond the enclosure, and two signed centre offsets `offsetMm` in mm from that face's centre. The drawing has to supply all dimensions, including evidence for centred hubs.

| Kind | Required faces |
| --- | --- |
| LB | top, back |
| LL | top, left |
| LR | top, right |
| C | top, bottom |
| T | top, bottom, and either left or right |

Top and bottom offsets are X,Z. Left and right use Y,Z. Back uses X,Y. Hub IDs match face names. The insertion point is the enclosure centre. The visible box and cylinders are product envelopes, suitable for coordination. They omit internal cavities, cover thickness and thread geometry. Document the access designation separately with `pullPointSource` only if supported. The model stores the citation. It cannot prove access is clear or verify a pull path.

### Sweeps

Set `kind` to `sweep`. Supply `angleDeg` above 0 and up to 90, centreline `radiusMm`, and `inletStraightMm` and `outletStraightMm` to the tangent points. Use zero for a documented absence of a straight. Only uniform round sections with circular bore are supported. The `inlet` starts at the insertion point. The path starts along +X and turns towards +Y. Rotate the placement to orient the sweep. The `outlet` is at the end of the second straight. The sweep is a modeled part with a hollow section and requires the host geometry engine.

### Couplings

Set `kind` to `coupling` for an inline straight-through raceway coupling (such as set-screw, compression, threaded or solvent-weld). Supply overall `lengthMm`, sleeve `outerDiameterMm` and per-end `insertionDepthMm` (with `2 * insertionDepthMm < lengthMm` so a center stop remains). `outerDiameterMm` must contain both the supplied raceway outside diameter and any standard outside diameter from the routing table. Optional `couplingStyle` (`"set_screw" | "compression" | "threaded" | "solvent_weld"`) records drawing metadata without inferring a listing. The insertion point is the coupling centre; `inlet` sits at `-lengthMm / 2` along `-X` and `outlet` sits at `+lengthMm / 2` along `+X`.

### Connectors

Set `kind` to `connector` for an enclosure or box knockout raceway connector. Supply raceway-side `bodyLengthMm` and `bodyDiameterMm`, enclosure-side `threadLengthMm` and `threadDiameterMm`, and `insertionDepthMm` (`< bodyLengthMm`). `bodyDiameterMm` must contain both the supplied outside diameter and any standard outside diameter from the routing table, and `internalAreaMm2` must fit inside `threadDiameterMm`. Optional `connectorStyle` (`"set_screw" | "compression" | "threaded" | "insulated_throat"`) records drawing metadata only. The insertion point `[0, 0, 0]` sits at the enclosure shoulder stop: `raceway` sits at `-bodyLengthMm` along `-X` (matching conduit material and trade size) and `enclosure` sits at `+threadLengthMm` along `+X` (carrying `"electrical.port_kind": "enclosure_knockout"` and `"electrical.thread_diameter_mm"`).

## What the model carries

The normal part command stores fixed type quantities and the drawing reference. `param.trade_size`, `param.outside_diameter` and `param.internal_area` read them back (plus body, sweep, coupling or connector dimensions). The host can include them in part schedules. The run connects to the hub face at nominal size. Material mismatch is rejected through the common connector check. The optional `kernel.run_material` connector value holds an exact run material ID.

This work covers native project model persistence and plan views for bodies (`LB`, `LL`, `LR`, `T`, `C`), circular sweeps, inline couplings and box/enclosure connectors. There is no dedicated IFC raceway classification, fabrication export, bundled manufacturer catalog, bend compliance check, or verified pull-point reset. Trace through inline products when checking a path independently. A route ending at a part alone does not establish a pull point.

[Software tests](./__tests__/manufactured-raceway.test.ts) use synthetic records only.
