/** @jest-environment node */
import { lintScript } from "@permitzip/bim-script";
import { scriptAsPlainCode } from "../src/child";

const kit = 'import { defineScript } from "@permitzip/bim-script";';
const definition = 'defineScript({ kind: "layout", reads: {}, parameters: {}, run() {} });';

describe("default export in a script", () => {
  it.each([
    "",
    " ",
    "\n",
    'const label = "; export default 42"; /* ; export default 0 */ ',
    'const inch = /"/;\n',
    'const inches = () => { return /* unit */ /"/; }; ',
    'const separator = /; export default /; ',
    'const marks = /[/"\']/; ',
    'const slash = /\\/"/; ',
    "const ratio = 10 / 2 / 5; ",
    "const ratio = 10 / 2; ",
  ])(
    "checks and binds the same export with %j between statements",
    (between) => {
      const source = kit + between + "export default " + definition;
      expect(lintScript(source)).toEqual([]);
      expect(scriptAsPlainCode(source)).toBe("const { defineScript } = __kit;" + between + "__exports.default = " + definition);
    },
  );

  it("reports the line of an inline export that is not a script definition", () => {
    expect(lintScript(kit + '\nconst value = { kind: "layout" }; export default value;')).toEqual([
      expect.objectContaining({ rule: "shape", line: 2, message: expect.stringContaining("isn't defineScript") }),
    ]);
  });

  it("ignores an export inside a label or comment", () => {
    const source = kit + '\nconst label = "; export default defineScript("; // ; export default ' + definition;
    expect(lintScript(source)).toEqual([expect.objectContaining({ line: 0, message: expect.stringContaining("has no") })]);
    expect(scriptAsPlainCode(source)).not.toContain("__exports.default");
  });
});
