/**
 * Civil site engineering, grading authoring, earthwork, and FHWA HEC-22 storm
 * hydraulics: sets projected NAD83/NAVD88 CRS (US survey feet), imports an
 * existing LandXML 1.2 TIN, authors building pad / curb / ADA walk feature
 * lines, builds a composited proposed Constrained Delaunay TIN, computes
 * shrink/swell earthwork balance, runs Kirpich Tc + HEC-22 HGL/EGL + inlet
 * capacity + TR-55 detention routing, and lays out C-101 (Site Grading Plan)
 * and C-301 (10x vertically exaggerated Storm Profile + live HEC-22 Inlet
 * Capacity Curve chart).
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- civil-site`.
 */
import { defineScript, units, building, documents, civil } from "@permitzip/bim-script";

const ft = units.ft;

const EXISTING_LANDXML = `<?xml version="1.0"?>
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
  reads: { levels: true, calc: ["civil.earthwork_balance"] },
  parameters: {},
  run(ctx) {
    ctx.label("Civil site grading, feature lines, earthwork, and HEC-22 storm hydraulics (C-101 & C-301)");

    const siteLevel = building.level(ctx, { name: "Site", elevation: ft(0) });

    // 1. Projected CRS, vertical datum, US survey feet, grid factor, and benchmark.
    building.setSiteCrs(ctx, {
      crsCode: "EPSG:2283",
      crsLabel: "NAD83 / State Plane North (ftUS)",
      horizontalDatum: "NAD83",
      verticalDatum: "NAVD88",
      linearUnit: "ftUS",
      gridScaleFactor: 0.99995,
      benchmarks: [{ id: "bm-1", name: "BM-1", elevation: ft(100), description: "Synthetic benchmark" }],
    });

    // 2. Import Existing Grade LandXML TIN, then author proposed feature lines and triangulate Proposed Grade.
    civil.importLandXml(ctx, { landXml: EXISTING_LANDXML, level: siteLevel });
    const padId = civil.featureLine(ctx, {
      name: "Building Pad",
      role: "building_pad",
      closed: true,
      level: siteLevel,
      vertices: [
        { x: ft(20), y: ft(25), elevation: ft(100.5), label: "FFE" },
        { x: ft(60), y: ft(25), elevation: ft(100.5), label: "FFE" },
        { x: ft(60), y: ft(75), elevation: ft(100.5), label: "FFE" },
        { x: ft(20), y: ft(75), elevation: ft(100.5), label: "FFE" },
      ],
    });
    const adaWalkId = civil.featureLine(ctx, {
      name: "ADA Entry Walk",
      role: "ada_route",
      level: siteLevel,
      vertices: [
        { x: ft(20), y: ft(50), elevation: ft(100.5), label: "FFE" },
        { x: ft(5), y: ft(50), gradePctFromPrev: -2.0, label: "EP" },
      ],
    });
    const proposedId = civil.buildGradingSurface(ctx, {
      name: "Proposed Grade",
      role: "proposed",
      level: siteLevel,
      featureLineIds: [padId, adaWalkId],
      compositeBaseSurfaceId: "gs-existing-grade",
    });

    // 3. Compute topsoil-stripped, shrink/swell-adjusted prismoidal earthwork balance.
    const earthwork = civil.earthwork(ctx, {
      existingId: "gs-existing-grade",
      proposedId,
      topsoilDepth: units.in(6),
      cutShrinkFactor: 0.85,
      fillSwellFactor: 1.15,
    });

    // 4. Sample proposed elevation at pad center via kernel terrain query.
    const padCenter = building.surfaceElevation(ctx, { x: ft(40), y: ft(50), elementId: proposedId });

    // 5. Run Kirpich Tc, FHWA HEC-22 HGL/EGL backwater, inlet capacity, and TR-55 detention routing.
    const tc = civil.timeOfConcentration(ctx, {
      method: "kirpich",
      length: ft(350),
      slopeFtPerFt: 0.02,
      minInletTimeMin: 5,
      returnPeriodYr: 10,
    });
    const hgl = civil.hec22Hgl(ctx, {
      segments: [
        { from: "CI-1", to: "SMH-1", diameter: units.in(15), flowCfs: 2.2, length: ft(50), invUpper: ft(95.6), invLower: ft(95.1), rimElev: ft(100.0) },
        { from: "SMH-1", to: "OF-1", diameter: units.in(18), flowCfs: 3.8, length: ft(35), invUpper: ft(94.9), invLower: ft(94.55), rimElev: ft(100.0) },
      ],
    });
    const inlet = civil.inletCapacity(ctx, {
      placement: "on_grade",
      inletType: "combo",
      flowCfs: 2.2,
      longitudinalSlope: 0.02,
      crossSlope: 0.02,
      maxSpread: ft(8),
    });
    const detention = civil.detentionRouting(ctx, {
      area: 1.8,
      rainfallIn: 4.2,
      curveNumber: 84,
      tcMin: 12,
      basin: {
        kind: "pond",
        stages: [
          { stage_ft: 92, area_ft2: 3500 },
          { stage_ft: 95, area_ft2: 7500 },
          { stage_ft: 97, area_ft2: 10500 },
        ],
      },
      outlets: [
        { kind: "orifice_circular", invert_ft: 92, diameter_ft: 0.75 },
        { kind: "weir_rectangular", crest_ft: 95.5, length_ft: 5.0 },
      ],
    });

    // 6. Place Civil Site Grading Plan on Sheet C-101 at engineering scale 1" = 20' (scale 240).
    const c101 = documents.sheet(ctx, { number: "C-101", name: "Civil Site Grading Plan", discipline: "civil", group: "Civil" });
    const plan = documents.planView(ctx, { level: siteLevel, name: "Site Grading Plan", scale: 240, discipline: "civil" });
    documents.place(ctx, c101, plan, { x: units.mm(260), y: units.mm(260) });

    // 7. Place 10x vertically exaggerated Storm Sewer Profile and live HEC-22 Inlet Capacity Curve on Sheet C-301.
    const c301 = documents.sheet(ctx, { number: "C-301", name: "Storm Sewer Profile & Hydraulics", discipline: "civil", group: "Civil" });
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
        { id: "fg", label: "PROPOSED GRADE", style: "solid", points: [{ station: ft(0), elevation: ft(100.0) }, { station: ft(50), elevation: ft(100.5) }, { station: ft(100), elevation: ft(99.2) }] },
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
        { label: "PROPOSED", values: [{ station: ft(0), text: "100.00" }, { station: ft(50), text: "100.50" }, { station: ft(100), text: "99.20" }] },
        { label: "EXISTING", values: [{ station: ft(0), text: "100.00" }, { station: ft(50), text: "99.75" }, { station: ft(100), text: "98.50" }] },
      ],
    });
    documents.place(ctx, c301, profile, { x: units.mm(260), y: units.mm(220) });
    civil.placeInletChart(
      ctx,
      c301,
      { x: units.mm(540), y: units.mm(150), width: units.mm(180), height: units.mm(115) },
      { title: "HEC-22 INLET CAPACITY CURVE", designHeadFt: 0.35, designFlowCfs: 2.2 },
    );

    ctx.report("Civil engineering summary", {
      proposedId,
      padCenterElevationFt: padCenter ? Number((padCenter.elevationMm / 304.8).toFixed(2)) : null,
      earthwork,
      tc,
      hgl,
      inlet,
      detention,
    });
  },
});
