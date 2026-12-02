/**
 * Civil site grading, CRS georeferencing, and storm profile: sets projected
 * NAD83/NAVD88 CRS (US survey feet), imports existing and proposed LandXML 1.2
 * TIN surfaces, computes prismoidal cut and fill, samples terrain elevation,
 * and places both a grading plan (C-101, 1" = 20') and a 10x vertically
 * exaggerated storm sewer profile (C-301, 1" = 50' H, 1" = 5' V).
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- civil-site`.
 */
import { defineScript, units, building, documents } from "@permitzip/bim-script";

const ft = units.ft;

const SITE_LANDXML = `<?xml version="1.0"?>
<LandXML version="1.2">
  <Units><Imperial linearUnit="foot"/></Units>
  <Surfaces>
    <Surface name="Existing Grade">
      <Definition surfType="TIN">
        <Pnts>
          <P id="1">0 0 100.0</P>
          <P id="2">0 100 98.0</P>
          <P id="3">80 100 99.5</P>
          <P id="4">80 0 101.5</P>
          <P id="5">40 50 99.75</P>
        </Pnts>
        <Faces>
          <F>1 2 5</F>
          <F>2 3 5</F>
          <F>3 4 5</F>
          <F>4 1 5</F>
        </Faces>
      </Definition>
    </Surface>
    <Surface name="Proposed Pad">
      <Definition surfType="TIN">
        <Pnts>
          <P id="1">0 0 100.0</P>
          <P id="2">0 100 100.0</P>
          <P id="3">80 100 100.0</P>
          <P id="4">80 0 100.0</P>
          <P id="5">40 50 100.0</P>
        </Pnts>
        <Faces>
          <F>1 2 5</F>
          <F>2 3 5</F>
          <F>3 4 5</F>
          <F>4 1 5</F>
        </Faces>
      </Definition>
    </Surface>
  </Surfaces>
</LandXML>`;

export default defineScript({
  kind: "layout",
  // The cut and fill calc reads the model: naming it here brings the grading surfaces it needs.
  reads: { levels: true, calc: ["civil.surface_cut_fill"] },
  parameters: {},
  run(ctx) {
    ctx.label("Civil site grading, CRS, and storm sewer profile: import TINs, compute earthwork, and lay out C-101 & C-301");

    const siteLevel = building.level(ctx, { name: "Site", elevation: ft(0) });

    // Record projected CRS, vertical datum, US survey feet, grid factor, and benchmark.
    building.setSiteCrs(ctx, {
      crsCode: "EPSG:2283",
      crsLabel: "NAD83 / State Plane North (ftUS)",
      horizontalDatum: "NAD83",
      verticalDatum: "NAVD88",
      linearUnit: "ftUS",
      gridScaleFactor: 0.99995,
      benchmarks: [{ id: "bm-1", name: "BM-1", elevation: ft(100), description: "Synthetic benchmark" }],
    });

    // Import both LandXML 1.2 TIN surfaces onto the Site level.
    ctx.edit({ type: "civil.import_landxml_surfaces", landXml: SITE_LANDXML, levelId: siteLevel });

    // Compute prismoidal cut, fill, net (fill - cut), and overlap area.
    const earthwork = ctx.calc({
      calc: "civil.surface_cut_fill",
      inputs: { existingId: "gs-existing-grade", proposedId: "gs-proposed-pad" },
    });

    // Sample proposed elevation at pad center via kernel terrain query.
    const padCenter = building.surfaceElevation(ctx, { x: ft(40), y: ft(50), elementId: "gs-proposed-pad" });

    // Place Civil Site Grading Plan on Sheet C-101 at engineering scale 1" = 20' (scale 240).
    const c101 = documents.sheet(ctx, { number: "C-101", name: "Civil Site Grading Plan", discipline: "civil", group: "Civil" });
    const plan = documents.planView(ctx, { level: siteLevel, name: "Site Grading Plan", scale: 240, discipline: "civil" });
    documents.place(ctx, c101, plan, { x: units.mm(260), y: units.mm(260) });

    // Place 10x vertically exaggerated Storm Sewer Profile (1" = 50' H, 1" = 5' V) on Sheet C-301.
    const c301 = documents.sheet(ctx, { number: "C-301", name: "Storm Sewer Profile", discipline: "civil", group: "Civil" });
    const profile = documents.profileView(ctx, {
      name: "Storm Line A Profile",
      discipline: "civil",
      horizontalScale: 600,
      verticalScale: 60,
      startStation: ft(0),
      endStation: ft(100),
      minElevation: ft(90),
      maxElevation: ft(104),
      stationMajorStep: ft(25),
      elevationMajorStep: ft(2),
      series: [
        { id: "eg", label: "EXISTING GRADE", style: "dashed", points: [{ station: ft(0), elevation: ft(100.0) }, { station: ft(50), elevation: ft(99.75) }, { station: ft(100), elevation: ft(98.5) }] },
        { id: "fg", label: "PROPOSED GRADE", style: "solid", points: [{ station: ft(0), elevation: ft(100.0) }, { station: ft(50), elevation: ft(100.0) }, { station: ft(100), elevation: ft(99.2) }] },
        { id: "hgl", label: "10-YR HGL", style: "halftone", points: [{ station: ft(10), elevation: ft(97.1) }, { station: ft(60), elevation: ft(96.4) }, { station: ft(95), elevation: ft(95.8) }] },
      ],
      structures: [
        { id: "ci-1", label: "CI-1", station: ft(10), top: ft(100.0), bottom: ft(95.5), width: ft(4), inverts: [{ label: "INV OUT 15\"", elevation: ft(95.6) }] },
        { id: "smh-1", label: "SMH-1", station: ft(60), top: ft(100.0), bottom: ft(94.8), width: ft(4), inverts: [{ label: "INV IN 15\"", elevation: ft(95.1) }, { label: "INV OUT 18\"", elevation: ft(94.9) }] },
        { id: "of-1", label: "OF-1", station: ft(95), top: ft(99.2), bottom: ft(94.4), width: ft(4), inverts: [{ label: "INV IN 18\"", elevation: ft(94.55) }] },
      ],
      runs: [
        { id: "st-1", label: "50 LF 15\" RCP", startStation: ft(10), startInvert: ft(95.6), endStation: ft(60), endInvert: ft(95.1), diameter: units.in(15), slopeLabel: "1.00%" },
        { id: "st-2", label: "35 LF 18\" RCP", startStation: ft(60), startInvert: ft(94.9), endStation: ft(95), endInvert: ft(94.55), diameter: units.in(18), slopeLabel: "1.00%" },
      ],
      crossings: [
        { id: "xing-san", label: "8\" SAN CROSSING", station: ft(38), elevation: ft(93.4), diameter: units.in(8) },
      ],
      bands: [
        { label: "PROPOSED", values: [{ station: ft(0), text: "100.00" }, { station: ft(50), text: "100.00" }, { station: ft(100), text: "99.20" }] },
        { label: "EXISTING", values: [{ station: ft(0), text: "100.00" }, { station: ft(50), text: "99.75" }, { station: ft(100), text: "98.50" }] },
      ],
    });
    documents.place(ctx, c301, profile, { x: units.mm(360), y: units.mm(290) });

    ctx.report("Earthwork cut and fill", { earthwork, padCenterElevationFt: padCenter ? Number((padCenter.elevationMm / 304.8).toFixed(2)) : null });
  },
});
