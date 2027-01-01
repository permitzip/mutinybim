/**
 * @jest-environment node
 *
 * Which provider runs assistants' scripts and which makes presentation
 * renders. A host that builds the app can replace either one alone; the other
 * still comes from the settings. The start-up log names what was chosen.
 */
import type { PresentationRenderer } from "@permitzip/bim-mcp";
import { computeProviders } from "../src/compute-providers";
import type { HostedScripts } from "../src/script-sandbox";

/** Test-only shared secret: long enough, and plainly not real. */
const SECRET = "compute-providers-test-secret-".padEnd(48, "0");
const machine = (name: string, fallback: "refuse" | "local" = "refuse") => ({ url: `http://${name}.internal`, secret: SECRET, fallback });

const renderer: PresentationRenderer = async () => {
  throw new Error("not asked to render here");
};
const scripts: HostedScripts = {
  sealed: true,
  where: "in the host's own box",
  availability: async () => ({ ok: true }),
  run: async () => ({ ok: false, code: "runner_error", message: "not asked to run here", ms: 0 }),
};

describe("where scripts and renders run", () => {
  it("is named for the start-up log from the settings when the host passes nothing", () => {
    expect(computeProviders({}).where).toEqual({ scripts: "sealed", renders: "this machine" });
    expect(computeProviders({ scripts: { mode: "off" }, scriptMachine: machine("scripts") }).where.scripts).toBe("off");
    expect(computeProviders({ render: machine("render", "local"), scriptMachine: machine("scripts") }).where).toEqual({ scripts: "sealed, on the script machine at scripts.internal", renders: "render machine at render.internal, else this machine" });
    expect(computeProviders({ render: { ...machine("render"), workerParts: 4 } }).where.renders).toBe("render worker at render.internal");
  });

  it("says which machine isn't set up, and never a secret", () => {
    const warned = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { where } = computeProviders({ render: { issue: "no address" }, scriptMachine: { issue: "no address" } });
      expect(where).toEqual({ scripts: "refused: the script machine isn't set up", renders: "refused: the render machine isn't set up" });
      expect(computeProviders({ render: { issue: "no address", worker: true } }).where.renders).toBe("refused: the render worker isn't set up");
      expect(JSON.stringify(computeProviders({ render: machine("render"), scriptMachine: machine("scripts") }).where)).not.toContain(SECRET);
    } finally {
      warned.mockRestore();
    }
  });

  it("lets a host replace the renderer alone, or the scripts alone, over the settings", () => {
    const config = { render: machine("render"), scriptMachine: machine("scripts") };
    const ownRenderer = computeProviders(config, { renderer });
    expect(ownRenderer.renderer).toBe(renderer);
    expect(ownRenderer.where).toEqual({ scripts: "sealed, on the script machine at scripts.internal", renders: "the host's own renderer" });
    const ownScripts = computeProviders(config, { scripts });
    expect(ownScripts.scripts).toBe(scripts);
    expect(ownScripts.renderer).toBeDefined();
    expect(ownScripts.where).toEqual({ scripts: "the host's own: in the host's own box", renders: "render machine at render.internal" });
  });

  it("starts nothing of its own, and so has nothing to end, for scripts the host passed", () => {
    const warned = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const local = computeProviders({ scripts: { mode: "local" } });
      expect(local.dispose).toBeDefined();
      local.dispose?.();
      expect(computeProviders({ scripts: { mode: "local" } }, { scripts }).dispose).toBeUndefined();
      // A half-set render machine the host replaced is never asked, so it isn't warned about either.
      warned.mockClear();
      computeProviders({ render: { issue: "no address" } }, { renderer, scripts });
      expect(warned).not.toHaveBeenCalled();
    } finally {
      warned.mockRestore();
    }
  });
});
