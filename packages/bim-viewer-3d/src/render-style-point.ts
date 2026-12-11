import { defineExtensionPoint } from "@permitzip/bim-kernel/packs";

/**
 * Render styles (reserved, contract 1.9.0, `viewer.render_style` v1): how the
 * 3D view draws a model (shaded, hidden line, material colours, a
 * presentation look), registered by an add-on as `<pack>.<name>`. The shape
 * is settled now so the contract can be published; nothing reads the point
 * yet. Its reader arrives with the rendering engine after release, in a
 * viewer chunk the page loads on demand: this file is never imported by the
 * Building Model page (`ui.first_chunk.kb` holds), and it is not re-exported
 * from the package entry.
 */

export interface RenderMaterialDef {
  /** Which elements take it: a category, class or material id the registry knows. */
  readonly match: { readonly category?: string; readonly classId?: string; readonly material?: string };
  /** sRGB hex, "#rrggbb". */
  readonly color: string;
  /** 0 (clear) to 1 (opaque). Absent: 1. */
  readonly opacity?: number;
  /** 0 (matte) to 1 (mirror). Absent: the style's default. */
  readonly roughness?: number;
  readonly metalness?: number;
}

export interface RenderPostProcessDef {
  /** Screen-space ambient occlusion (GTAO) in corners, reveals, and crevices. */
  readonly ao?: boolean;
  /** Ambient occlusion strength multiplier in [0, 3] (default 1.15). */
  readonly aoIntensity?: number;
  /** Subtle HDR optical bloom on luminous diffusers and sunlit glazing. */
  readonly bloom?: boolean;
  /** Bloom intensity in [0, 2] (default 0.22). */
  readonly bloomStrength?: number;
  /** Luminance threshold for bloom in [0, 4] (default 0.92). */
  readonly bloomThreshold?: number;
  /** Post-process anti-aliasing pass (`"smaa"` or `"none"`). */
  readonly antialias?: "none" | "smaa";
}

export interface RenderSkyDef {
  readonly kind: "solid" | "physical";
  readonly turbidity?: number;
  readonly rayleigh?: number;
  readonly mieCoefficient?: number;
  readonly mieDirectionalG?: number;
}

export interface RenderShadowDef {
  /** Number of shadow-casting interior spotlights in realistic mode (0..8). */
  readonly maxSpotShadows?: number;
  /** Project IES angular beam profiles onto spotlight cookies when available. */
  readonly iesProjection?: boolean;
}

export interface RenderStyleDef {
  /** `<pack>.<name>`. */
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  /** How surfaces draw. */
  readonly shading: "shaded" | "flat" | "hidden_line" | "wireframe" | "realistic" | (string & {});
  /** Edges drawn over surfaces, and their colour. */
  readonly edges?: { readonly color: string; readonly widthPx?: number };
  /** Hide CAD wireframe/feature edge overlays for clean photorealistic rendering. */
  readonly hideEdges?: boolean;
  /** Upgrade glazing, coated wood, terrazzo, and fabrics to `MeshPhysicalMaterial`. */
  readonly physicalMaterials?: boolean;
  /** Post-processing stack (GTAO, Bloom, SMAA). */
  readonly postProcess?: RenderPostProcessDef;
  /** Physical atmospheric sky dome or flat background color. */
  readonly sky?: RenderSkyDef;
  /** Reflection environment source (`"sky"` = live sky PMREM, `"studio"` = softbox studio, `"room"` = interior room, `"none"`). */
  readonly environment?: "studio" | "sky" | "room" | "none";
  /** Shadow and luminaire projection settings. */
  readonly shadows?: RenderShadowDef;
  /** When true, engage progressive multi-sample studio accumulation while the camera rests. */
  readonly progressiveStudio?: boolean;
  /** First match wins; elements no row matches keep the viewer's colours. */
  readonly materials?: readonly RenderMaterialDef[];
  readonly background?: string;
}

/** Built-in default realistic presentation style applied when a view uses `visualStyle: "realistic"`. */
export const DEFAULT_REALISTIC_RENDER_STYLE: RenderStyleDef = {
  id: "viewer.realistic",
  label: "Realistic PBR",
  description: "Physical sky, PBR normal/roughness/AO maps, GTAO crevice shadows, IES light projection, and subtle optical bloom.",
  shading: "realistic",
  hideEdges: true,
  physicalMaterials: true,
  postProcess: {
    ao: true,
    aoIntensity: 0.75,
    bloom: true,
    bloomStrength: 0.1,
    bloomThreshold: 1.65,
    antialias: "smaa",
  },
  sky: {
    kind: "physical",
    turbidity: 3.2,
    rayleigh: 1.4,
    mieCoefficient: 0.005,
    mieDirectionalG: 0.82,
  },
  environment: "sky",
  shadows: {
    maxSpotShadows: 2,
    iesProjection: true,
  },
  progressiveStudio: false,
};

export const RENDER_STYLE_POINT = defineExtensionPoint<RenderStyleDef>({
  id: "viewer.render_style",
  version: 1,
  label: "Render styles",
  idOf: (s) => s.id,
});

const HEX = /^#[0-9a-f]{6}$/i;

/** Problems with render-style rows, in words (pack conformance). */
export function renderStyleRowProblems(items: readonly RenderStyleDef[]): string[] {
  const out: string[] = [];
  for (const s of items) {
    if (s.label.trim().length === 0) out.push(`render style ${s.id} has no label`);
    if (s.edges && !HEX.test(s.edges.color)) out.push(`render style ${s.id}: edge colour "${s.edges.color}" isn't #rrggbb`);
    if (s.background !== undefined && !HEX.test(s.background)) out.push(`render style ${s.id}: background "${s.background}" isn't #rrggbb`);
    for (const m of s.materials ?? []) {
      if (!HEX.test(m.color)) out.push(`render style ${s.id}: colour "${m.color}" isn't #rrggbb`);
      for (const [k, v] of [["opacity", m.opacity], ["roughness", m.roughness], ["metalness", m.metalness]] as const) if (v !== undefined && !(v >= 0 && v <= 1)) out.push(`render style ${s.id}: ${k} must be between 0 and 1`);
      if (m.match.category === undefined && m.match.classId === undefined && m.match.material === undefined) out.push(`render style ${s.id}: a material row matches nothing`);
    }
  }
  return out;
}
