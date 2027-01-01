// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { mkdirSync, writeFileSync } from "node:fs";
import { checkInformation, openIfc } from "../../bim-pack-structural/src/fabrication/core.js";
import { checkIfcIds } from "../src/ids-check";

/** Mutiny reads IDS documents in two places: a narrow reader for doors, and the one steel fabrication uses. Where both take a rule they have to give the same answer. `IDS_READERS_OUT` writes the files for a third, outside reader. */
const ifc = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [NotAssigned]'),'2;1');
FILE_NAME('doors.ifc','2026-12-31T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4X3_ADD2'));
ENDSEC;
DATA;
#1=IFCCARTESIANPOINT((0.,0.,0.));
#2=IFCAXIS2PLACEMENT3D(#1,$,$);
#3=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#2,$);
#4=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#5=IFCUNITASSIGNMENT((#4));
#6=IFCPROJECT('0000000000000000000001',$,'Doors',$,$,$,$,(#3),#5);
#7=IFCLOCALPLACEMENT($,#2);
#10=IFCDOOR('0000000000000000000010',$,'D-1',$,$,#7,$,$,2134.,914.,.DOOR.,.SINGLE_SWING_LEFT.,$);
#11=IFCDOOR('0000000000000000000011',$,'D-2',$,$,#7,$,$,2134.,914.,.DOOR.,.SINGLE_SWING_LEFT.,$);
#20=IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL('60 min'),$);
#21=IFCPROPERTYSET('0000000000000000000021',$,'Pset_DoorCommon',$,(#20));
#22=IFCRELDEFINESBYPROPERTIES('0000000000000000000022',$,$,$,(RATED),#21);
ENDSEC;
END-ISO-10303-21;
`;
const ids = (requires: string, version = "IFC4X3_ADD2"): string => `<?xml version="1.0" encoding="UTF-8"?>
<ids xmlns="http://standards.buildingsmart.org/IDS" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://standards.buildingsmart.org/IDS http://standards.buildingsmart.org/IDS/1.0/ids.xsd"><info><title>Doors</title></info><specifications><specification name="Doors" ifcVersion="${version}"><applicability minOccurs="1" maxOccurs="unbounded"><entity><name><simpleValue>IFCDOOR</simpleValue></name></entity></applicability><requirements>${requires}</requirements></specification></specifications></ids>`;
const property = (name: string, type: string, value = ""): string => `<property cardinality="required" dataType="${type}"><propertySet><simpleValue>Pset_DoorCommon</simpleValue></propertySet><baseName><simpleValue>${name}</simpleValue></baseName>${value && `<value><simpleValue>${value}</simpleValue></value>`}</property>`;
const both = "#10,#11", one = "#10";

it.each<[string, string, string, number]>([
  ["the right value on every door", both, property("FireRating", "IFCLABEL", "60 min"), 0],
  ["one door without the property", one, property("FireRating", "IFCLABEL", "60 min"), 1],
  ["another value", both, property("FireRating", "IFCLABEL", "90 min"), 2],
  ["a value of another type", both, property("FireRating", "IFCTEXT", "60 min"), 2],
  ["another property name", both, property("FireRating2", "IFCLABEL", "60 min"), 2],
  ["a name only one door has", both, "<attribute><name><simpleValue>Name</simpleValue></name><value><simpleValue>D-1</simpleValue></value></attribute>", 1],
])("finds the same doors with %s", (name, rated, rule, failing) => {
  const file = ifc.replace("RATED", rated), document = ids(rule), narrow = checkIfcIds(file, document), [spec] = checkInformation(document, openIfc(file));
  if (process.env.IDS_READERS_OUT) { const to = `${process.env.IDS_READERS_OUT}/${name.replace(/\W+/g, "-")}`; mkdirSync(to, { recursive: true }); writeFileSync(`${to}/doors.ifc`, file); writeFileSync(`${to}/rule.ids`, document); writeFileSync(`${to}/failing.txt`, String(failing)); }
  expect([spec?.applicable, spec?.failures.length]).toEqual([2, failing]);
  expect(narrow).toMatchObject({ status: failing ? "fail" : "pass", checked: 2, passed: 2 - failing });
});
it("is passed by neither where the document is for another version of the standard", () => {
  const file = ifc.replace("RATED", both), document = ids(property("FireRating", "IFCLABEL", "60 min"), "IFC2X3");
  expect(checkIfcIds(file, document).status).toBe("not-checked");
  expect(() => checkInformation(document, openIfc(file))).toThrow(/IFC2X3/);
});
