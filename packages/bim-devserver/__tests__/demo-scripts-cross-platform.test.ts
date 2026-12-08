/**
 * Regression for #660: `npm run demo` failed on Windows because the demo scripts
 * set the model with the POSIX prefix form (`BIM_DEV_MODEL=showcase node ...`),
 * which cmd.exe and PowerShell do not understand. Every demo script must run
 * without an inline environment-variable assignment.
 */
import * as fs from "node:fs";
import * as path from "node:path";

describe("demo npm scripts are cross-platform (#660)", () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  const demoScripts = Object.entries(pkg.scripts).filter(([name]) => name === "demo" || name.startsWith("demo:"));

  it("has demo scripts to check", () => {
    expect(demoScripts.length).toBeGreaterThan(0);
  });

  it.each(demoScripts)("%s does not use an inline VAR=value prefix", (_name, command) => {
    expect(command).not.toMatch(/(^|\s|&&)[A-Z_][A-Z0-9_]*=\S/);
  });
});
