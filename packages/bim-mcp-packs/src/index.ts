/**
 * @deprecated All non-core MCP servers and legacy single-purpose tool packs
 * in `@permitzip/bim-mcp-packs` are deprecated in favor of the core MCP server
 * (`@permitzip/bim-mcp`, `/mcp`, at most 10 tools) + `@permitzip/bim-script`.
 *
 * `@permitzip/bim-mcp-packs`: legacy MutinyBIM tool families beyond the core,
 * kept temporarily for backwards compatibility while workflows migrate to
 * `@permitzip/bim-script`.
 */
export * from "./runtime";
export * from "./capabilities";
export { registerBimToolPacks, type BimToolPacksHost } from "./compose";
export { localToolPacks, localToolPacksHost } from "./local";
export { BIM_ADDITIVE_TOOL_NAMES, BIM_OPEN_WORLD_TOOL_NAMES, bimToolAnnotations, withBimToolAnnotations } from "./support/tool-annotations";
export * as calc from "./calc/index";
export * as coordination from "./coordination/index";
export * as drawings from "./drawings/index";
export * as library from "./library/index";
export * as models from "./models/index";
export * as parts from "./parts/index";
export * as routing from "./routing/index";
export * as trades from "./trades/index";
export * as views from "./views/index";
