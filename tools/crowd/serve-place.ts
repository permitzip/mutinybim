// SPDX-License-Identifier: Apache-2.0
/** Forklifts in rows of ten, away from everything else in the Showcase. 12 m apart, or CROWD_GAP_MM: closer puts everyone near everyone. */
const GAP = Number(process.env.CROWD_GAP_MM ?? 12_000);
export const place = (i: number) => ({ x: 60_000 + GAP * (i % 10), y: 1_100_000 + GAP * Math.floor(i / 10) });
