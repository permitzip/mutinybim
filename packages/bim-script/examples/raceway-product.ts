// SPDX-License-Identifier: Apache-2.0
/** Synthetic drawing records only. Use verified dimensions and distinct type IDs for real products. */
import { defineScript, electrical } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["part_type"] },
  parameters: {},
  run(ctx) {
    const bodyId = "example.raceway-ll", sweepId = "example.raceway-sweep";
    const couplingId = "example.raceway-coupling", connectorId = "example.raceway-connector";
    if (ctx.model.find(bodyId) || ctx.model.find(sweepId) || ctx.model.find(couplingId) || ctx.model.find(connectorId)) {
      throw new Error("The sample types already exist. Use a fresh model.");
    }
    const section = {
      maker: "Synthetic", source: "Example drawing A, page 1", conduitType: "emt",
      tradeInches: 0.75, outsideDiameterMm: 23.42, internalAreaMm2: 343,
    } as const;
    const body = electrical.racewayProduct(ctx, {
      ...section, catalog: "LL-1", kind: "LL", widthMm: 48, lengthMm: 160, depthMm: 55,
      hubs: [
        { face: "top", offsetMm: [0, 0], projectionMm: 20, diameterMm: 30 },
        { face: "left", offsetMm: [0, 0], projectionMm: 20, diameterMm: 30 },
      ],
    });
    const sweep = electrical.racewayProduct(ctx, {
      ...section, catalog: "SW-1", kind: "sweep", angleDeg: 90, radiusMm: 157,
      inletStraightMm: 30, outletStraightMm: 50,
    });
    const coupling = electrical.racewayProduct(ctx, {
      ...section, catalog: "CP-1", kind: "coupling", lengthMm: 52, outerDiameterMm: 28,
      insertionDepthMm: 22, couplingStyle: "set_screw",
    });
    const connector = electrical.racewayProduct(ctx, {
      ...section, catalog: "CN-1", kind: "connector", bodyLengthMm: 34, bodyDiameterMm: 30,
      threadLengthMm: 14, threadDiameterMm: 26.6, insertionDepthMm: 22, connectorStyle: "insulated_throat",
    });
    ctx.report("Type dimensions in mm and mm²", {
      body: body.typeValues,
      sweep: sweep.typeValues,
      coupling: coupling.typeValues,
      connector: connector.typeValues,
    });
    ctx.edit({
      type: "save_part_types",
      types: [
        { typeId: bodyId, definition: body },
        { typeId: sweepId, definition: sweep },
        { typeId: couplingId, definition: coupling },
        { typeId: connectorId, definition: connector },
      ],
    });
    ctx.note({ publicNote: "Add synthetic EMT body, sweep, coupling and connector fitting types for the drawing example." });
  },
});
