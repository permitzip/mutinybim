/**
 * Build-time hook populated only in the throwaway `--catalog` bundle by
 * `build.ts` to report the exact runtime export-name -> `[moduleSpecifier, sourceName]`
 * map of `@permitzip/bim-script/src/index.ts`. In every shipped bundle this
 * stub returns `null` so no extra code rides along.
 */
export function kitExportMap(): Readonly<Record<string, readonly [specifier: string, sourceKey: string]>> | null {
  return null;
}
