const ROWS = [
  {
    "mark": "DSTR1A",
    "sheet": "A101-R0",
    "host": "L1-bridge-15",
    "axis": "h",
    "centreSheetM": [
      25.672,
      16.013
    ],
    "widthMm": 2170,
    "layer": "A-FIRE-PROT-45MIN",
    "x": 12488,
    "y": 23062,
    "separation": "45 min",
    "basis": "A101-R0; A-FIRE-PROT-45MIN; A001-R1 note 10; line OBSERVED | REPORTED; host association INFERRED | REPORTED"
  },
  {
    "mark": "DSTR2A",
    "sheet": "A101-R0",
    "host": "L1-bridge-9",
    "axis": "v",
    "centreSheetM": [
      46.906,
      13.909
    ],
    "widthMm": 1062,
    "layer": "A-FIRE-PROT-2HR",
    "x": 33722,
    "y": 25166,
    "separation": "2 h",
    "basis": "A101-R0; A-FIRE-PROT-2HR; A001-R1 note 10; line OBSERVED | REPORTED; host association INFERRED | REPORTED"
  },
  {
    "mark": "D108",
    "sheet": "A101-R0",
    "axis": "h",
    "centreSheetM": [
      23.714,
      15.35
    ],
    "widthMm": 916,
    "layer": null,
    "host": "L1-glazed-D108",
    "x": 10530,
    "y": 23725,
    "separation": "no separation annotated",
    "basis": "A101-R0; no separation annotated; A001-R1 note 10; line OBSERVED | REPORTED; host association INFERRED | REPORTED"
  },
  {
    "mark": "D216A",
    "sheet": "A102-R0",
    "host": "L2-WH028",
    "axis": "h",
    "centreSheetM": [
      33.784,
      15.311
    ],
    "widthMm": 1000,
    "layer": "A-FIRE-PROT-NR",
    "x": 20600,
    "y": 23764,
    "separation": "non-rated",
    "basis": "A102-R0; A-FIRE-PROT-NR; A001-R1 note 10; line OBSERVED | REPORTED; host association INFERRED | REPORTED"
  },
  {
    "mark": "D216B",
    "sheet": "A102-R0",
    "host": "L2-WH028",
    "axis": "h",
    "centreSheetM": [
      37.084,
      15.311
    ],
    "widthMm": 1000,
    "layer": null,
    "x": 23900,
    "y": 23764,
    "separation": "no separation annotated",
    "basis": "A102-R0; no separation annotated; A001-R1 note 10; line OBSERVED | REPORTED; host association INFERRED | REPORTED"
  },
  {
    "mark": "D217",
    "sheet": "A102-R0",
    "host": "L2-WH028",
    "axis": "h",
    "centreSheetM": [
      39.434,
      15.311
    ],
    "widthMm": 1000,
    "layer": null,
    "x": 26250,
    "y": 23764,
    "separation": "no separation annotated",
    "basis": "A102-R0; no separation annotated; A001-R1 note 10; line OBSERVED | REPORTED; host association INFERRED | REPORTED"
  },
  {
    "mark": "D218",
    "sheet": "A102-R0",
    "host": "L2-WH028",
    "axis": "h",
    "centreSheetM": [
      42.084,
      15.311
    ],
    "widthMm": 1000,
    "layer": null,
    "x": 28900,
    "y": 23764,
    "separation": "no separation annotated",
    "basis": "A102-R0; no separation annotated; A001-R1 note 10; line OBSERVED | REPORTED; host association INFERRED | REPORTED"
  },
  {
    "mark": "D219",
    "sheet": "A102-R0",
    "host": "L2-WH028",
    "axis": "h",
    "centreSheetM": [
      45.134,
      15.311
    ],
    "widthMm": 1000,
    "layer": null,
    "x": 31950,
    "y": 23764,
    "separation": "no separation annotated",
    "basis": "A102-R0; no separation annotated; A001-R1 note 10; line OBSERVED | REPORTED; host association INFERRED | REPORTED"
  },
  {
    "mark": "DSTR2C",
    "sheet": "A102-R0",
    "host": "L2-WH028",
    "axis": "h",
    "centreSheetM": [
      47.487,
      15.311
    ],
    "widthMm": 1062,
    "layer": "A-FIRE-PROT-45MIN",
    "x": 34303,
    "y": 23764,
    "separation": "45 min",
    "basis": "A102-R0; A-FIRE-PROT-45MIN; A001-R1 note 10; line OBSERVED | REPORTED; host association INFERRED | REPORTED"
  }
];
import { defineScript } from "@permitzip/bim-script";

type Element = { id: string; values?: Record<string, unknown> };
type Door = Element & { mark: string; hostId: string; width: number; position: { x: number; y: number } };

export default defineScript({
  kind: "layout",
  reads: { kinds: ["opening", "wall"] },
  parameters: {},
  run(ctx) {
    const doors = ctx.model.ofKind("opening") as unknown as Door[];
    const walls = new Map((ctx.model.ofKind("wall") as unknown as Element[]).map(w => [w.id, w]));
    const updates = new Map<string, Record<string, string | number>>();
    function set(el: Element, key: string, value: string | number) {
      if (el.values?.[key] === value) return;
      const changes = updates.get(el.id) ?? {};
      changes[key] = value;
      updates.set(el.id, changes);
    }
    for (const row of ROWS) {
      const matches = doors.filter(d => d.mark === row.mark);
      const door = matches[0];
      if (matches.length !== 1 || !door) throw new Error("Missing or ambiguous opening " + row.mark);
      const host = walls.get(door.hostId);
      if (host?.values?.["station9.source"] !== row.sheet + " " + row.host ||
          door.width !== row.widthMm || door.position.x !== row.x || door.position.y !== row.y) {
        throw new Error("Opening moved outside its reviewed plan window: " + row.mark);
      }
      set(door, "station9.fire_separation", row.separation);
      set(door, "station9.fire_separation_source", row.basis);
      set(host, "station9.fire_separation_at_" + row.mark.toLowerCase(), row.separation);
      if (door.values?.["station9.fire_separation"] !== row.separation)
        throw new Error("Reviewed opening disagrees with wall runs: " + row.mark);
    }
    for (const [id, values] of updates) ctx.edit({ type: "set_element_values", elementIds: [id], values });
    ctx.report("Reviewed opening host separations", { openings: ROWS.length, updated: updates.size });
  }
});
