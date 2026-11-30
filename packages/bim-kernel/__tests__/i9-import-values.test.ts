/**
 * @jest-environment node
 *
 * i9-import-values: a part type's parameters and values read from what a
 * linked model's file names a parameter for (`ImportProduct.typeValues` and
 * `ownValues`). A definition comes from the name, kind and unit the file
 * gives; a number is converted from the unit the file settles to the unit
 * the parameter stores, and is not stored when the file settles none.
 *
 * Fails before `import/values.ts`: nothing read these, and an imported part
 * type had no parameters.
 */
import {
  builtinPartTypes,
  instanceParameters,
  instanceValues,
  libraryParameters,
  partTypeIssues,
  readParameters,
  unnamedValuesNote,
  valuesLeftNote,
  type ImportProduct,
  type ImportValue,
  type ImportValueSets,
  type LibraryParameters,
  type ParamDef,
  type ParamValue,
  type ValuesLeft,
} from "@permitzip/bim-kernel";

const none: LibraryParameters = () => null;
const counts = (): ValuesLeft => ({ noUnit: 0, unnamed: 0, misfit: 0 });

function value(name: string, kind: string, v: ParamValue, more: { readonly unit?: string; readonly stored?: string; readonly label?: string } = {}): ImportValue {
  return { set: "Any_Set", property: `Property ${name}`, value: v, ...(more.unit ? { unit: more.unit } : {}), parameter: { name, kind, ...(more.stored ? { unit: more.stored } : {}), ...(more.label ? { label: more.label } : {}) } };
}

const sets = (values: readonly ImportValue[], unnamed = 0): ImportValueSets => ({ values, unnamed });

function product(sourceId: string, own: ImportValueSets | null): ImportProduct {
  return { sourceId, entity: "IfcBuildingElementProxy", predefinedType: null, objectType: null, name: sourceId, longName: null, tag: null, storeyId: null, typeId: "T1", typeName: "Type 1", hostId: null, groupIds: [], geometry: { extrusions: [], bounds: null, unread: null }, properties: {}, ...(own ? { ownValues: own } : {}), overall: { width: null, height: null }, material: null, ports: [] };
}

describe("i9-import-values", () => {
  it("a definition is the file's name, kind and unit, labelled by the file's label or the property's name", () => {
    const left = counts();
    const read = readParameters(sets([value("flow", "number", 5, { unit: "cfm", stored: "cfm", label: "Design flow" }), value("note", "text", "As drawn"), value("on", "boolean", true), value("finish", "material", "Steel")]), none, new Set(), left);
    expect(read.params).toEqual([
      { name: "flow", label: "Design flow", kind: "number", unit: "cfm" },
      { name: "note", label: "Property note", kind: "text" },
      { name: "on", label: "Property on", kind: "boolean" },
      { name: "finish", label: "Property finish", kind: "material" },
    ]);
    expect(read.values).toEqual({ flow: 5, note: "As drawn", on: true, finish: "Steel" });
    expect(left).toEqual(counts());
  });

  it("a number is converted from the file's unit to the unit the parameter stores, and crosses unchanged when they are the same", () => {
    const left = counts();
    const read = readParameters(
      sets([
        value("wide", "length", 2, { unit: "ft" }),
        value("turn", "angle", Math.PI / 2, { unit: "rad" }),
        value("power", "number", 1.5, { unit: "kW", stored: "w" }),
        value("load", "number", 0.1 + 0.2, { unit: "A", stored: "a" }),
        value("each", "number", 4, { unit: "ea", stored: "count" }),
        value("bare", "number", 7, { unit: "1" }),
      ]),
      none,
      new Set(),
      left,
    );
    expect(read.values).toEqual({ wide: 609.6, turn: 90, power: 1500, load: 0.1 + 0.2, each: 4, bare: 7 });
    expect(read.params.map((p) => [p.name, p.kind, p.unit])).toEqual([["wide", "length", undefined], ["turn", "angle", undefined], ["power", "number", "w"], ["load", "number", "a"], ["each", "number", "count"], ["bare", "number", undefined]]);
    expect(left).toEqual(counts());
  });

  it("a number whose unit the file doesn't settle, or settles as another kind of unit, isn't stored and is counted", () => {
    const left = counts();
    const read = readParameters(sets([value("power", "number", 1500, { stored: "w" }), value("wide", "length", 2, { unit: "A" }), value("odd", "number", 3, { unit: "not-a-unit", stored: "w" })]), none, new Set(), left);
    expect(read).toEqual({ params: [], values: {} });
    expect(left).toEqual({ noUnit: 3, unnamed: 0, misfit: 0 });
  });

  it("a unit of the same dimension that measures another kind of thing isn't converted: watts are not volt-amperes", () => {
    const left = counts();
    const read = readParameters(sets([value("apparent", "number", 1200, { unit: "W", stored: "va" }), value("real", "number", 1.2, { unit: "kW", stored: "w" }), value("share", "number", 0.925, { unit: "1", stored: "percent" }), value("each", "number", 3, { unit: "ea" })]), none, new Set(), left);
    expect(read.values).toEqual({ real: 1200, share: 92.5 });
    expect(read.params.map((p) => p.name)).toEqual(["real", "share"]);
    expect(left).toEqual({ noUnit: 2, unnamed: 0, misfit: 0 });
  });

  it("a parameter named like something every object has keeps its value", () => {
    const a = product("A", sets([value("constructor", "text", "Acme Builders"), value("serial", "text", "A-1")]));
    const left = counts();
    const params = instanceParameters([a], none, new Set(), left);
    expect(params.map((p) => p.name)).toEqual(["constructor", "serial"]);
    expect(instanceValues(a, params)).toEqual({ constructor: "Acme Builders", serial: "A-1" });
    const type = readParameters(sets([value("constructor", "text", "Acme Builders")]), none, new Set(), left);
    expect(Object.entries(type.values)).toEqual([["constructor", "Acme Builders"]]);
    expect(left).toEqual(counts());
  });

  it("what doesn't fit the parameter the file names isn't stored and is counted: a kind or unit nothing knows, a bad name, a value of the wrong sort, a name twice", () => {
    const left = counts();
    const read = readParameters(
      sets(
        [
          value("a", "colour", "red"),
          value("Not A Name", "text", "x"),
          value("b", "number", 1, { unit: "A", stored: "furlongs" }),
          value("c", "number", "twelve", { unit: "A", stored: "a" }),
          value("d", "boolean", "yes"),
          value("e", "text", "x".repeat(401)),
          value("f", "text", "kept"),
          value("f", "text", "second"),
          value("taken", "text", "x"),
        ],
        2,
      ),
      none,
      new Set(["taken"]),
      left,
    );
    expect(read).toEqual({ params: [{ name: "f", label: "Property f", kind: "text" }], values: { f: "kept" } });
    expect(left).toEqual({ noUnit: 0, unnamed: 2, misfit: 8 });
  });

  it("a choice with no built-in choices to offer is kept as text, so its value stays and the type is valid", () => {
    const read = readParameters(sets([value("mode", "choice", "auto")]), none, new Set(), counts());
    expect(read.params).toEqual([{ name: "mode", label: "Property mode", kind: "text" }]);
    expect(read.values).toEqual({ mode: "auto" });
  });

  it("the built-in type of the same name gives a parameter its limits, choices and default, while the value fits them", () => {
    const entry = builtinPartTypes().find((e) => e.definition.typeParams.some((p) => p.kind === "number" && p.min !== undefined) && e.definition.typeParams.some((p) => p.kind === "choice"));
    if (!entry) throw new Error("no built-in part type with a limited number and a choice");
    const def = entry.definition;
    const number = def.typeParams.find((p) => p.kind === "number" && p.min !== undefined) as ParamDef;
    const choice = def.typeParams.find((p) => p.kind === "choice") as ParamDef;
    const unit = number.unit === "count" ? "ea" : number.unit === "a" ? "A" : number.unit === "v" ? "V" : "1";
    const library = libraryParameters(def.category, def.typeName);
    const asFile = (p: ParamDef, v: ParamValue) => value(p.name, p.kind, v, { ...(p.kind === "number" ? { unit, ...(p.unit ? { stored: p.unit } : {}) } : {}), label: p.label });
    const fits = readParameters(sets([asFile(number, (number.min ?? 0) + 1), asFile(choice, choice.choices?.[0] ?? "")]), library, new Set(), counts());
    expect(fits.params).toEqual([number, choice]);
    // A value the built-in limits don't take: the limit goes, the value stays; a choice not on offer stays as text.
    const outside = readParameters(sets([asFile(number, (number.min ?? 0) - 1), asFile(choice, "not on offer")]), library, new Set(), counts());
    expect(outside.values).toEqual({ [number.name]: (number.min ?? 0) - 1, [choice.name]: "not on offer" });
    expect(outside.params.map((p) => [p.kind, p.min, p.choices])).toEqual([["number", undefined, undefined], ["text", undefined, undefined]]);
    // Another type name, or another category, gets nothing from it.
    expect(libraryParameters(def.category, `${def.typeName} (not it)`)(number.name)).toBeNull();
  });

  it("a type's instance parameters are every one a product of it has a value for, and each product keeps its own values", () => {
    const a = product("A", sets([value("serial", "text", "A-1"), value("set", "number", 10, { unit: "psi", stored: "psi" })]));
    const b = product("B", sets([value("on", "boolean", false), value("set", "number", 100, { unit: "kPa", stored: "psi" }), value("size", "text", "clashes with the type's")], 3));
    const c = product("C", null);
    const left = counts();
    const params = instanceParameters([a, b, c], none, new Set(["size"]), left);
    expect(params).toEqual([
      { name: "serial", label: "Property serial", kind: "text" },
      { name: "set", label: "Property set", kind: "number", unit: "psi" },
      { name: "on", label: "Property on", kind: "boolean" },
    ]);
    expect(left).toEqual({ noUnit: 0, unnamed: 3, misfit: 1 });
    expect(instanceValues(a, params)).toEqual({ serial: "A-1", set: 10 });
    expect(instanceValues(b, params)).toEqual({ on: false, set: 14.5037737730 });
    expect(instanceValues(c, params)).toEqual({});
    const definition = { familyName: "T", typeName: "T", category: "generic" as const, typeParams: [], typeValues: {}, instanceParams: params, connectors: [], geometry: [{ kind: "box" as const, center: [0, 0, 0] as [number, number, number], size: [1, 1, 1] as [number, number, number] }], symbol: [{ kind: "rect" as const, center: [0, 0] as [number, number], size: [1, 1] as [number, number] }], tagFields: ["mark"], source: { kind: "ifc" as const, entity: "IfcBuildingElementProxy", typeName: "T", boundingBoxGeometry: true as const } };
    expect(partTypeIssues(definition)).toEqual([]);
  });

  it("a type's note counts each real failure in plain words; values nobody named a parameter for are the whole file's one note, not the type's", () => {
    expect(valuesLeftNote(counts())).toBeNull();
    expect(valuesLeftNote({ noUnit: 0, unnamed: 12, misfit: 0 })).toBeNull();
    expect(unnamedValuesNote(0, 0)).toBeNull();
    expect(unnamedValuesNote(1, 1)).toBe("1 value on 1 part type wasn't brought in as a parameter (the file names no parameter for it); add the ones you need to the type by hand");
    expect(unnamedValuesNote(940, 312)).toBe("940 values on 312 part types weren't brought in as parameters (the file names no parameter for them); add the ones you need to the types by hand");
    expect(valuesLeftNote({ noUnit: 1, unnamed: 0, misfit: 0 })).toBe("1 value the file gives wasn't brought in as a parameter (1 is a number whose unit the file doesn't say); add it to the type by hand if you need it");
    expect(valuesLeftNote({ noUnit: 2, unnamed: 1, misfit: 3 })).toBe(
      "5 values the file gives weren't brought in as parameters (2 are numbers whose unit the file doesn't say; 3 don't fit the parameter the file names); add them to the type by hand if you need them",
    );
  });
});
