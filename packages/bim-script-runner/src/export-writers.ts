/**
 * Registers the IFC and CAD writers on the kernel's export point so
 * `ifc.exportReport`, `documents.exportReport`, and pack sheet reads see
 * the same writers a host's export runs. Loaded lazily by `child.ts` when
 * a run pins add-ons or accesses `ifc` / `documents`.
 */
import "@permitzip/bim-ifc";
import "@permitzip/bim-cad/export";
