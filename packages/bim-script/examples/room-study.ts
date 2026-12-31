// SPDX-License-Identifier: Apache-2.0
import { defineScript, thermal } from "@permitzip/bim-script";

// Append the returned fragment to the active copy's editor address.
// Check the selected room on shared air loops. Review mesh and time sensitivity before release.
// Only a human operator in the editor can approve a run and publish a field.
export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: { spaceId: { type: "text", label: "Space ID", default: "sp-217" } },
  run(ctx, { spaceId }) {
    ctx.report("Review the room study in Thermal and Loads", thermal.proposeRoomStudy(ctx, { spaceId }));
  },
});
