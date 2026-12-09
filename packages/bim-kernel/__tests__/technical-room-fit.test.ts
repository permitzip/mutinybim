/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { asElementId, asRevision, DEFAULT_SETTINGS, exampleFoldingLeaves, isPartModel3, partBodyPoses, partClearances, setPartMeshProvider, technicalRoomFitSchedule, type ModelState, type PartInstance, type PartTypeDefinition, type PartTypeElement, type Space } from "../src";
import { applyMat4 } from "../src/part-model/mat4";
import { boxCorners } from "../src/part-model/resolve-2";

const pt = (x:number,y:number) => ({x,y});
const id = asElementId;
const meta = (key:string) => ({id:id(key),version:1,authoredRev:{}});
const part: PartInstance = { ...meta("part"),kind:"part",typeId:id("type"),levelId:id("L1"),position:pt(2000,2000),rotationDeg:90,offsetMm:0,mark:"TF-01",values:{} };
const type: PartTypeElement = { ...meta("type"),kind:"part_type",definition:{
  familyName:"Cabinet",typeName:"Sample",category:"generic",typeParams:[],typeValues:{},instanceParams:[],
  geometry:[{kind:"box",center:[0,0,350],size:[2000,800,700]}],symbol:[{kind:"rect",center:[0,0],size:[2000,800]}],
  clearances:[{id:"service",name:"Sample service",purpose:"service_access",face:"front",depth:500}],
  connectors:[{id:"in",label:"Inlet",shape:"rect",domain:"duct",systemKind:"return_air",position:[0,-400,200],direction:[0,-1,0],width:300,height:200}],
  tagFields:[],source:{kind:"builtin",libraryVersion:"test"},
}};
const wide = [pt(0,0),pt(4400,0),pt(4400,4500),pt(0,4500)];
const notch = [pt(0,0),pt(4400,0),pt(4400,4500),pt(2150,4500),pt(2150,2100),pt(1800,2100),pt(1800,4500),pt(0,4500)];
const space = (key:string, outline:readonly {x:number;y:number}[]): Space => ({ ...meta(key),kind:"space",name:key,number:key,
  levelId:id("L1"),origin:{kind:"drawn"},bounds:{kind:"outline",outline} });
const model: ModelState = {modelId:"fit-model",revision:asRevision(10),settings:DEFAULT_SETTINGS,connections:[],elements:{
  L1:{...meta("L1"),kind:"level",name:"Floor",elevationMm:0},part,type,
  drawing:{...meta("drawing"),kind:"sheet",number:"Q-1",title:"Sample plan",viewIds:[]},
  roomy:space("roomy",wide),notched:space("notched",notch),
}};
const selection = { equipmentId:"part",drawingBasisIds:["drawing"],inletIds:["in","unused"],clearanceIds:["service","headroom"],
  variants:[{name:"Wide",regionId:"roomy"},{name:"Notched",regionId:"notched"}] };

it("uses the same rotated envelope and inlet for both plans, including where all footprint corners alone would pass", () => {
  const report = technicalRoomFitSchedule(model,selection);
  expect(report).toMatchObject({review:"geometry_only",basis:{drawingBasis:[{elementId:"drawing",version:1}],equipment:{orientationDeg:90,typeVersion:1},
    inlets:[{id:"in",atMm:{x:2400,y:2000,z:200}}, {id:"unused",atMm:null}]},variants:[
    {name:"Wide",regionName:"roomy roomy",footprint:{status:"inside_plan"},clearances:[{id:"service",status:"inside_plan"},{id:"headroom",status:"unmeasurable"}]},
    {name:"Notched",footprint:{status:"crosses_plan"},inlets:[{id:"in",status:"inside_plan"},{id:"unused",status:"unmeasurable"}]},
  ]});
  expect(technicalRoomFitSchedule(model,{...selection,variants:[...selection.variants].reverse()}).basisId).toBe(report.basisId);
  expect(technicalRoomFitSchedule({...model,elements:{...model.elements,part:{...part,rotationDeg:0}}},selection).basisId).not.toBe(report.basisId);
  expect(report.notChecked).toContain("code compliance and approval");
});

it("does not accept stale open, undrawn, or cross-level plan geometry", () => {
  const missing = {...model,elements:{...model.elements,notched:{...space("notched",notch),
    bounds:{kind:"bounded" as const,seed:pt(2000,2000),levelId:id("L1"),outline:notch,boundary:[],open:{near:pt(200,100)}}}}};
  expect(technicalRoomFitSchedule(missing,selection).variants[1]).toMatchObject({outline:null,footprint:{status:"unmeasurable"}});
  const wrongLevel = {...model,elements:{...model.elements,notched:{...space("notched",notch),levelId:id("other")}}};
  expect(technicalRoomFitSchedule(wrongLevel,{...selection,clearanceIds:[]}).variants[1]).toMatchObject({
    footprint:{status:"unmeasurable"},clearances:[{id:null,status:"unmeasurable"}],
  });
  expect(() => technicalRoomFitSchedule(model,{...selection,drawingBasisIds:["absent"]})).toThrow(/existing plan/);
});

describe("room fit for a travel whose sweep is uncertified", () => {
  const movingDef = (pivot: "nonlinear" | "affine"): PartTypeDefinition => {
    const base = exampleFoldingLeaves();
    if (!base.model || !isPartModel3(base.model)) throw new Error("schema 3 folding leaves");
    return {
      ...base,
      positions: base.positions?.map((position) => position.sweep
        ? { ...position, sweep: { ...position.sweep, steps: 4 } }
        : position),
      model: {
        ...base.model,
        closures: [],
        joints: base.model.joints.map((joint) => joint.kind !== "revolute" ? joint : {
          ...joint,
          value: joint.id === "pivot"
            ? pivot === "nonlinear" ? { formula: "90 * sin(fold_q * 720)" } : { formula: "90 * fold_q" }
            : 0,
        }),
      },
    };
  };

  const placedModel = (definition: PartTypeDefinition): { model: ModelState; part: PartInstance } => {
    const placedPart = { ...part, position: pt(3000, 3000), rotationDeg: 90 };
    const placedType = { ...type, definition };
    return {
      model: { ...model, elements: { ...model.elements, part: placedPart, type: placedType } },
      part: placedPart,
    };
  };

  const fitSpec = (clearanceId: string, regionIds: readonly [string, string]) => ({
    equipmentId: "part",
    drawingBasisIds: ["drawing"],
    inletIds: ["in"],
    clearanceIds: [clearanceId],
    variants: [{ name: "Tight", regionId: regionIds[0] }, { name: "Wide", regionId: regionIds[1] }],
  });

  const rectangle = (minX: number, minY: number, maxX: number, maxY: number) => [
    pt(minX, minY), pt(maxX, minY), pt(maxX, maxY), pt(minX, maxY),
  ];

  it("does not report sampled-only travel inside when an intermediate pose escapes the room", () => {
    const definition = movingDef("nonlinear");
    const { model: placed, part: placedPart } = placedModel(definition);
    const travel = partClearances(placed, placedPart).find((zone) => zone.id === "travel.swept");
    if (!travel) throw new Error("no travel envelope");
    expect(travel.uncertified).toBeDefined();
    expect(travel.reach).toBeDefined();

    const tightMinX = Math.min(...travel.corners.map((corner) => corner.x)) - 1;
    const tightMinY = Math.min(...travel.corners.map((corner) => corner.y)) - 1;
    const tightMaxX = Math.max(...travel.corners.map((corner) => corner.x)) + 1;
    const tightMaxY = Math.max(...travel.corners.map((corner) => corner.y)) + 1;
    const tight = rectangle(tightMinX, tightMinY, tightMaxX, tightMaxY);
    const fitModel = { ...placed, elements: {
      ...placed.elements,
      tight: space("tight", tight),
      wide: space("wide", rectangle(placedPart.position.x - 10000, placedPart.position.y - 10000, placedPart.position.x + 10000, placedPart.position.y + 10000)),
    } };

    const pointsAt = (fold_q: number) => partBodyPoses(definition, { fold_q }).flatMap((body) => body.drawnBounds.flatMap((bounds) =>
      boxCorners(bounds).map((corner) => {
        const [x, y] = applyMat4(body.transform, corner);
        return pt(placedPart.position.x - y, placedPart.position.y + x);
      }),
    ));
    const withinTight = (fold_q: number) => pointsAt(fold_q).every((point) =>
      point.x >= tightMinX && point.x <= tightMaxX && point.y >= tightMinY && point.y <= tightMaxY);
    expect(withinTight(0)).toBe(true);
    expect(withinTight(1)).toBe(true);
    expect(withinTight(0.125)).toBe(false);

    const report = technicalRoomFitSchedule(fitModel, fitSpec("travel.swept", ["tight", "wide"]));
    expect(report.variants[0]?.clearances).toMatchObject([{ id: "travel.swept", status: "crosses_plan" }]);
    expect(report.variants[1]?.clearances).toMatchObject([{ id: "travel.swept", status: "inside_plan" }]);

    const certified = placedModel(movingDef("affine"));
    const certifiedTravel = partClearances(certified.model, certified.part).find((zone) => zone.id === "travel.swept");
    expect(certifiedTravel).toBeDefined();
    expect(certifiedTravel?.uncertified).toBeUndefined();
    const certifiedReport = technicalRoomFitSchedule({ ...certified.model, elements: {
      ...certified.model.elements,
      wide: space("wide", rectangle(placedPart.position.x - 10000, placedPart.position.y - 10000, placedPart.position.x + 10000, placedPart.position.y + 10000)),
    } }, fitSpec("travel.swept", ["roomy", "wide"]));
    expect(certifiedReport.variants[1]?.clearances).toMatchObject([{ id: "travel.swept", status: "inside_plan" }]);
  });

  it("reports an uncertified travel without proven reach as unmeasurable", () => {
    const definition = movingDef("nonlinear");
    const { model: placed, part: placedPart } = placedModel(definition);
    setPartMeshProvider({
      get: () => { throw new Error("mesh unavailable"); },
      pieces: () => { throw new Error("convex pieces unavailable"); },
    });
    try {
      const withoutReach = partClearances(placed, placedPart).find((zone) => zone.id === "travel.swept");
      expect(withoutReach?.uncertified).toBeDefined();
      expect(withoutReach?.reach).toBeUndefined();
      const report = technicalRoomFitSchedule(placed, fitSpec("travel.swept", ["roomy", "notched"]));
      expect(report.basis.clearances).toMatchObject([{ id: "travel.swept", envelope: null, heightBandMm: null }]);
      expect(report.variants[0]?.clearances).toMatchObject([{
        id: "travel.swept",
        status: "unmeasurable",
        reason: expect.stringMatching(/no proven reach/i),
      }]);
    } finally {
      setPartMeshProvider(null);
    }
    expect(partClearances(placed, placedPart).find((zone) => zone.id === "travel.swept")?.reach).toBeDefined();
  });
});
