// SPDX-License-Identifier: Apache-2.0
import type { RoutedTensionFixture } from "@permitzip/bim-moves";

/** Independently replay supplied evidence. A malformed replay never requests a new solve. */
export async function routedTension(fixture: RoutedTensionFixture, replay?: { receipt: unknown }) {
  const { solveRoutedTension, readRoutedTension } = await import("@permitzip/bim-moves");
  const receipt = replay === undefined ? solveRoutedTension(fixture) : replay.receipt;
  const result = readRoutedTension(receipt, fixture);
  return result.status === "ok"
    ? { receipt, verdict: result.summary.verdict, reason: result.summary.failure ?? result.summary.stop }
    : { receipt: null, verdict: "rejected" as const, reason: result.reason };
}
