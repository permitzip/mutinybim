/** @jest-environment node */
import { PLACEMENT_ANCHORS_FEATURE, VIEW_3D_ANNOTATIONS_FEATURE } from "@permitzip/bim-kernel";
import { clientProtocol, peerHas, serverProtocol } from "../src/protocol-version";

it("advertises plan placement anchors and locked 3D annotations together on both peers", () => {
  for (const protocol of [clientProtocol(), serverProtocol()]) {
    expect(peerHas(protocol, PLACEMENT_ANCHORS_FEATURE)).toBe(true);
    expect(peerHas(protocol, VIEW_3D_ANNOTATIONS_FEATURE)).toBe(true);
  }
});
