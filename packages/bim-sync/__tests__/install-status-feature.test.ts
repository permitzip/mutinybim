/**
 * @jest-environment node
 *
 * #2291: this release advertises `construction:install_status` on both sides,
 * so `set_install_status` works between peers of this release. A writer
 * refuses while any peer lacks it, so an older peer is never sent the field.
 */
import { INSTALL_STATUS_FEATURE } from "@permitzip/bim-kernel";
import { CLIENT_FEATURES, PROTOCOL_FEATURES, SERVER_FEATURES, clientProtocol, peerHas, serverProtocol } from "../src/protocol-version";

describe("installed status protocol", () => {
  it("both sides of this release advertise installed status", () => {
    expect(PROTOCOL_FEATURES.constructionInstallStatus).toBe(INSTALL_STATUS_FEATURE);
    expect(CLIENT_FEATURES).toContain(INSTALL_STATUS_FEATURE);
    expect(SERVER_FEATURES).toContain(INSTALL_STATUS_FEATURE);
    expect(peerHas(serverProtocol(), INSTALL_STATUS_FEATURE)).toBe(true);
    expect(peerHas(clientProtocol(), INSTALL_STATUS_FEATURE)).toBe(true);
    expect(peerHas(undefined, INSTALL_STATUS_FEATURE)).toBe(false);
  });
});
