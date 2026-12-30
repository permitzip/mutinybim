// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./line-lengths.bimscript.js", import.meta.url), "utf8");
const shim = source.replace('import { defineScript, routes } from "@permitzip/bim-script";',
  'const defineScript = x => x, routes = { reviewSelection: (ctx, spec) => ctx.review(spec) };');
const script = (await import("data:text/javascript," + encodeURIComponent(shim))).default;
const ref = (elementId, port) => ({ elementId, port });

function route() {
  const segment = (id, length, start, end) => ({
    id, kind: "run_segment", systemId: "sys", domain: "pipe", links: { start, end }, branches: [], axisLength: { value: length, unit: "m" },
  });
  const turn = (id, angle, a, b) => ({
    id, kind: "run_fitting", systemId: "sys", fittingType: "elbow", turnDegrees: angle,
    ports: [{ id: "a", link: a }, { id: "b", link: b }],
  });
  return {
    sys: { id: "sys", kind: "mep_system", systemKind: "refrigerant" },
    pump: { kind: "part", links: { source: ref("z", "start") } },
    coil: { kind: "part", links: { load: ref("x", "end") } },
    z: segment("z", 4, ref("pump", "source"), ref("b", "a")),
    b: turn("b", 90, ref("z", "end"), ref("a", "end")),
    a: segment("a", 4, ref("c", "a"), ref("b", "b")),
    c: turn("c", 45, ref("a", "start"), ref("x", "start")),
    x: segment("x", 4.06, ref("c", "b"), ref("coil", "load")),
  };
}

function check(elements, values = {}, changes = {}) {
  const reports = [];
  const before = JSON.stringify(elements);
  script.run({
    model: { find: id => elements[id] }, report: (_, value) => reports.push(value),
    review: ({ members, expectedOpen }) => ({
      revision: 12, components: [members], members: members.slice().sort().map(id => elements[id]),
      issues: [], excluded: [], unexpectedOpen: [], expectedOpenNotFound: [], outside: Array(2 - expectedOpen.length), ...changes,
    }),
  }, { first: "z", radiusMm: 100, limitM: 12, fieldBends: true, openStudy: false, uncertaintyMm: 0, ...values });
  assert.equal(reports.length, 1);
  assert.equal(JSON.stringify(elements), before);
  return reports[0];
}

test("follows reciprocal links in either direction and accounts for each turn exactly once", () => {
  const m = route();
  for (const first of ["x", "z"]) {
    const r = check(m, { first });
    assert.equal(r.legs, 3);
    assert.equal(r.bends.length, 2);
    assert.ok(Math.abs(r.developedM - 12.01277673654) < 1e-9);
    assert.equal(r.comparison, "above");
  }
  assert.equal(check(m, { uncertaintyMm: 13 }).comparison, "at or within uncertainty of limit");
  assert.equal(check(m, { limitM: 12.013 }).comparison, "below");
  assert.equal(check(m, { limitM: 0 }).comparison, "no limit supplied");
});

test("a short shared leg cannot absorb the setbacks of both turns", () => {
  const m = route();
  m.a.axisLength.value = 0.130;
  assert.match(check(m).reason, /overlap/);
  m.a.axisLength.value = 0.142;
  assert.equal(check(m).status, "design estimate");
});

test("withholds the total on ambiguous geometry, an unknown radius or an incomplete path", () => {
  for (const change of [
    m => { delete m.b; }, m => { m.z.links.end.port = "b"; }, m => { delete m.coil.links.load; },
    m => { m.a.branches.push("spur"); }, m => { m.a.flex = true; }, m => { m.c.turnDegrees = null; },
    m => { m.x.systemId = "other"; }, m => { m.b.fittingType = "tee"; }, m => { m.sys.systemKind = "domestic_hot_water"; },
  ]) {
    const m = route();
    change(m);
    assert.equal(check(m).status, "unverified");
  }
  assert.equal(check(route(), { first: "a" }).status, "unverified");
  assert.equal(check(route(), { radiusMm: 0 }).status, "unverified");
  assert.equal(check(route(), { fieldBends: false }).status, "unverified");
  assert.equal(check(route(), {}, { issues: ["mismatch"] }).status, "unverified");
  assert.equal(check(route(), {}, { components: [[], []] }).status, "unverified");
});

test("only an explicit study can leave an end open", () => {
  const m = route();
  delete m.z.links.start;
  assert.equal(check(m).status, "unverified");
  assert.equal(check(m, { openStudy: true }).ends[0].open, true);
});
