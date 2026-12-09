/**
 * @jest-environment node
 *
 * This release advertises `drafting:callouts`, so a view can store callouts
 * as their own drafting category between a client and model server of this
 * release. An older peer's list does not contain it, and the kernel refuses
 * the write.
 */
import { DRAFTING_CALLOUTS_FEATURE } from "@permitzip/bim-kernel";
import { CLIENT_FEATURES, PROTOCOL_FEATURES, SERVER_FEATURES, clientProtocol, peerHas, serverProtocol } from "../src/protocol-version";

describe("drafting callouts protocol", () => {
  it("both sides of this release advertise callouts as their own drafting category", () => {
    expect(PROTOCOL_FEATURES.draftingCallouts).toBe(DRAFTING_CALLOUTS_FEATURE);
    expect(CLIENT_FEATURES).toContain(DRAFTING_CALLOUTS_FEATURE);
    expect(SERVER_FEATURES).toContain(DRAFTING_CALLOUTS_FEATURE);
    expect(peerHas(serverProtocol(), DRAFTING_CALLOUTS_FEATURE)).toBe(true);
    expect(peerHas(clientProtocol(), DRAFTING_CALLOUTS_FEATURE)).toBe(true);
  });
});
