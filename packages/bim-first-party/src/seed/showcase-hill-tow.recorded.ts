// SPDX-License-Identifier: Apache-2.0
// Recorded from check-hill-tow by bim-script's hill-tow.test.ts. Do not edit by hand.
export const RECORDED_HILL_TOWS: readonly (readonly [string, { readonly up: string; readonly hold: string; readonly down: string; readonly spinning: string; readonly grip: readonly number[]; readonly sureUpToPct: number; readonly sureNotAtPct: number; readonly reasons: readonly string[] }])[] = [
  [
    "Front axle drives, no trailer",
    {
      "up": "met",
      "hold": "met",
      "down": "met",
      "spinning": "keeps climbing",
      "grip": [
        0.18,
        0.23
      ],
      "sureUpToPct": 20.5,
      "sureNotAtPct": 29.8,
      "reasons": []
    }
  ],
  [
    "Front axle drives, trailer",
    {
      "up": "met",
      "hold": "met",
      "down": "met",
      "spinning": "not proven",
      "grip": [
        0.25,
        0.36
      ],
      "sureUpToPct": 12.9,
      "sureNotAtPct": 21.5,
      "reasons": []
    }
  ],
  [
    "Rear axle drives, trailer",
    {
      "up": "not_proven",
      "hold": "met",
      "down": "met",
      "spinning": "not proven",
      "grip": [
        0.33,
        0.53
      ],
      "sureUpToPct": 7.8,
      "sureNotAtPct": 20.3,
      "reasons": [
        "rear may not pull it up: grip needed 0.333 to 0.524, stated 0.450 to 0.550."
      ]
    }
  ],
  [
    "Both drive, locked, trailer",
    {
      "up": "met",
      "hold": "met",
      "down": "met",
      "spinning": "keeps climbing",
      "grip": [
        0.15,
        0.19
      ],
      "sureUpToPct": 27.4,
      "sureNotAtPct": 39.3,
      "reasons": []
    }
  ]
];
