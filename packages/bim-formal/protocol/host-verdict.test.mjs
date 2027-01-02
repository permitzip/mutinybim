/** Checks that need no Java: the host verdict model, its lane in verify.mjs, its claim and its README table agree. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { items } from "../report.mjs";
import * as verdict from "./host-verdict.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const model = await readFile(join(here, "models", verdict.moduleName + ".tla"), "utf8");
const readme = await readFile(join(here, "README.md"), "utf8");
const defined = (name) => new RegExp("^" + name + "(\\([^)]*\\))? ==", "mu").test(model);
const rules = verdict.invariants.filter((name) => name !== "TypeOK");
const claim = items.find(({ number }) => number === verdict.claimItem);

test("every rule, broken-rule control and witness the lane runs is in the host verdict model", () => {
  for (const name of [...verdict.invariants, ...verdict.witnesses]) assert.ok(defined(name), name + " is not defined");
  const inModel = new Set([...model.matchAll(/Mutant [=#] "([a-z-]+)"/gu)].map((match) => match[1]));
  assert.deepEqual([...inModel].sort(), verdict.mutants.map(([mutant]) => mutant).sort());
  assert.match(model, /^Spec == Init \/\\ \[\]\[Next\]_vars$/mu);
  assert.match(model, /^CONSTANT Mutant$/mu);
  assert.ok(model.includes(verdict.source), "the model does not name the code it transcribes");
});

test("each host verdict rule has exactly one mutant that must break it", () => {
  assert.deepEqual(verdict.mutants.map(([, rule]) => rule).sort(), [...rules].sort());
});

test("claim 13 asks for the witnesses that the host verdict lane produces", () => {
  assert.equal(claim?.id, "host-verdict-protocol");
  assert.equal(claim.method, "model-checked");
  assert.ok(claim.boundary.includes(verdict.source));
  assert.deepEqual(claim.assertions.map(({ id }) => id), [verdict.assertionId]);
  assert.deepEqual(claim.assertions[0].witnesses, verdict.witnesses.map((predicate) => ({
    kind: "tlc",
    path: verdict.moduleName + "-" + predicate + "/tlc.log",
    predicate,
    models: [verdict.moduleName + "-model/" + verdict.moduleName + ".tla", verdict.moduleName + "-" + predicate + "/" + verdict.moduleName + ".tla"],
  })));
});

test("the README table lists every host verdict rule with its mutant", () => {
  const section = readme.slice(readme.indexOf("## Host verdict"));
  assert.ok(section.length > 20, "the README has no host verdict section");
  for (const [mutant, rule] of verdict.mutants) {
    assert.match(section, new RegExp("\\| `" + rule + "` \\| `" + mutant + "` \\|", "u"), rule + " is missing from the README table");
  }
  for (const witness of verdict.witnesses) assert.ok(section.includes(witness), witness + " is missing from the README");
});
