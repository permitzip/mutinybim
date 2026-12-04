/** @jest-environment node */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkPinnedIfcIds, MAX_PINNED_IDS_BYTES } from "../ifc-ids-check";
import { issueSyntheticIfc } from "./ids-fixtures/issued-example";

const ids = readFileSync(join(__dirname, "ids-fixtures", "door-name.ids"));
const encode = (text: string) => new TextEncoder().encode(text);
const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const pinsOf = (ifc: Uint8Array, requirement: Uint8Array) => ({ ifcSha256: digest(ifc), idsSha256: digest(requirement) });
const check = (ifc: Uint8Array, requirement = ids as Uint8Array) => checkPinnedIfcIds(ifc, requirement, pinsOf(ifc, requirement));

it("checks a user-authored Name rule on the actual issued IFC and matches the exact decoded string", () => {
  const issued = issueSyntheticIfc(["Entrée & Est", "Other Door"]);
  const receipt = check(issued.bytes);
  expect(receipt).toMatchObject({
    profile: "ids-1.0-ifc-door-name/v1", status: "fail", pins: pinsOf(issued.bytes, ids), ifcSchema: "IFC4X3_ADD2",
    rule: { identifier: "example-door-name", expected: "Entrée & Est" }, checked: 2, passed: 1, failed: 1,
    findings: [{ globalId: issued.report.globalIds["door-1"], reason: "different-name" }],
  });
  expect(check(issueSyntheticIfc(["Entrée & Est"]).bytes)).toMatchObject({ status: "pass", checked: 1, passed: 1, failed: 0, findings: [] });
  expect(check(issueSyntheticIfc([]).bytes)).toMatchObject({ status: "fail", checked: 0, failed: 0, reason: "no-required-objects" });
});

it("checks both recorded pins before interpreting either input", () => {
  const { bytes } = issueSyntheticIfc(["Entrée & Est"]);
  const pins = pinsOf(bytes, ids);
  expect(checkPinnedIfcIds(encode("incomplete STEP"), ids, pins)).toMatchObject({ status: "not-checked", code: "pin-mismatch", reason: expect.stringContaining("IFC bytes") });
  expect(checkPinnedIfcIds(bytes, encode("<bad>"), pins)).toMatchObject({ status: "not-checked", code: "pin-mismatch", reason: expect.stringContaining("IDS bytes") });
  expect(check(bytes, new Uint8Array(MAX_PINNED_IDS_BYTES + 1))).toMatchObject({ status: "not-checked", code: "input-limit" });
});

it("doesn't silently pass extra specifications, different cardinality, or unsupported rules", () => {
  const { bytes } = issueSyntheticIfc(["Entrée & Est"]);
  const text = ids.toString("utf8");
  const inside = /<specification .*?<\/specification>/s.exec(text)?.[0];
  if (!inside) throw new Error("expected a single authored specification");
  for (const outside of [
    text.replace("</specifications>", `${inside}</specifications>`),
    text.replace('<attribute cardinality="required">', '<attribute cardinality="optional">'),
    text.replace('minOccurs="1"', 'minOccurs="0"'),
    text.replace("<simpleValue>Name</simpleValue>", "<simpleValue>Description</simpleValue>"),
    text.replace("<simpleValue>IFCDOOR</simpleValue>", "<simpleValue>IFCWALL</simpleValue>"),
    text.replace("IDS/1.0/ids.xsd", "IDS/0.9/ids.xsd"),
    text.replace("<value>", '<value xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:restriction base="xs:string"><xs:pattern value=".*"/></xs:restriction>').replace("<simpleValue>Entrée &amp; Est</simpleValue>", ""),
    text.replace("<ids ", '<!DOCTYPE ids SYSTEM "https://example.invalid/never-load.dtd"><ids '),
  ]) expect(check(bytes, encode(outside))).toMatchObject({ status: "not-checked", code: "unsupported-ids" });
  expect(check(bytes, encode('<ids xmlns="http://standards.buildingsmart.org/IDS">'))).toMatchObject({ status: "not-checked", code: "unreadable-ids" });
});

it("distinguishes a missing Name from an unreadable or ambiguous STEP record", () => {
  const { text } = issueSyntheticIfc(["Entrée & Est"]);
  const door = /^(#\d+=IFCDOOR\(.*;)/m.exec(text)?.[1];
  if (!door) throw new Error("expected a door occurrence");
  const blank = door.replace(/(IFCDOOR\('[^']+',[^,]+,)'[^']+'/u, "$1$");
  expect(blank).not.toBe(door);
  expect(check(encode(text.replace(door, () => blank)))).toMatchObject({ status: "fail", checked: 1, findings: [{ reason: "missing-name" }] });
  expect(check(encode(text.replace(door, () => `${door}\n${door}`)))).toMatchObject({ status: "not-checked", code: "unreadable-ifc" });
  expect(check(encode(text.replace(door, () => `${door}\n${door.replace(/^#\d+/, "#99900")}`)))).toMatchObject({ status: "not-checked", code: "unreadable-ifc", reason: expect.stringContaining("GlobalId") });
  expect(check(encode(text.replace("FILE_SCHEMA(('IFC4X3_ADD2'))", "FILE_SCHEMA(('IFC4'))")))).toMatchObject({ status: "not-checked", code: "unsupported-ifc" });
});

it("counts every failure but keeps a bounded GlobalId sample", () => {
  const { bytes } = issueSyntheticIfc(Array.from({ length: 22 }, (_, i) => `Door ${i + 1}`));
  const receipt = check(bytes);
  expect(receipt).toMatchObject({ status: "fail", checked: 22, failed: 22, passed: 0 });
  if (receipt.status === "not-checked") throw new Error(receipt.reason);
  expect(receipt.findings).toHaveLength(20);
});
