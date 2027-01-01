// SPDX-License-Identifier: Apache-2.0
// Recorded from check-wheel-loads by bim-script's wheel-loads.test.ts. Do not edit by hand.
export const RECORDED_WHEEL_LOADS: readonly (readonly [string, { readonly verdict: string; readonly kN: Readonly<Record<string, readonly number[] | null>> } & Readonly<Record<string, unknown>>])[] = [
  [
    "Level, loaded",
    {
      "verdict": "met",
      "tips": "no",
      "sharing": "range",
      "kN": {
        "front": [
          26,
          32.1
        ],
        "rear": [
          11.9,
          16.7
        ],
        "front_wheel_left": [
          4,
          24.1
        ],
        "front_wheel_right": [
          4,
          24.1
        ],
        "rear_wheel_left": [
          0,
          16.7
        ],
        "rear_wheel_right": [
          0,
          16.7
        ]
      },
      "reasons": [
        "It doesn't tip, but rear_wheel_left and rear_wheel_right may each carry nothing."
      ]
    }
  ],
  [
    "Level, rear axle pivots at its middle",
    {
      "verdict": "met",
      "tips": "no",
      "sharing": "statics",
      "kN": {
        "front": [
          26,
          32.1
        ],
        "rear": [
          11.9,
          16.7
        ],
        "front_wheel_left": [
          11.6,
          17.5
        ],
        "front_wheel_right": [
          11.6,
          17.5
        ],
        "rear_wheel_left": [
          5.9,
          8.4
        ],
        "rear_wheel_right": [
          5.9,
          8.4
        ]
      },
      "reasons": []
    }
  ],
  [
    "Up 15%, left side high by 5%",
    {
      "verdict": "met",
      "tips": "no",
      "sharing": "range",
      "kN": {
        "front": [
          22.4,
          28.7
        ],
        "rear": [
          14.5,
          20
        ],
        "front_wheel_left": [
          0,
          22.6
        ],
        "front_wheel_right": [
          2.1,
          25.2
        ],
        "rear_wheel_left": [
          0,
          20
        ],
        "rear_wheel_right": [
          0,
          20
        ]
      },
      "reasons": [
        "It doesn't tip, but front_wheel_left, rear_wheel_left and rear_wheel_right may each carry nothing."
      ]
    }
  ],
  [
    "Down 15%",
    {
      "verdict": "not_proven",
      "tips": "no",
      "sharing": "range",
      "kN": {
        "front": [
          28.4,
          35.3
        ],
        "rear": [
          8.5,
          13.5
        ],
        "front_wheel_left": [
          6.7,
          23.8
        ],
        "front_wheel_right": [
          6.7,
          23.8
        ],
        "rear_wheel_left": [
          0,
          13.5
        ],
        "rear_wheel_right": [
          0,
          13.5
        ]
      },
      "reasons": [
        "The load on front isn't inside its limit in every case.",
        "The load on rear isn't inside its limit in every case.",
        "It doesn't tip, but rear_wheel_left and rear_wheel_right may each carry nothing."
      ]
    }
  ],
  [
    "Level, towing 6 to 8 kN",
    {
      "verdict": "met",
      "tips": "no",
      "sharing": "range",
      "kN": {
        "front": [
          23.5,
          30.7
        ],
        "rear": [
          13.3,
          19.6
        ],
        "front_wheel_left": [
          1.3,
          24.3
        ],
        "front_wheel_right": [
          1.3,
          24.3
        ],
        "rear_wheel_left": [
          0,
          19.6
        ],
        "rear_wheel_right": [
          0,
          19.6
        ]
      },
      "reasons": [
        "It doesn't tip, but rear_wheel_left and rear_wheel_right may each carry nothing."
      ]
    }
  ],
  [
    "Skip raised, load still in it",
    {
      "verdict": "short",
      "tips": "yes",
      "sharing": "range",
      "kN": {
        "front": null,
        "rear": null,
        "front_wheel_left": null,
        "front_wheel_right": null,
        "rear_wheel_left": null,
        "rear_wheel_right": null
      },
      "reasons": [
        "It tips over front_wheel_left and front_wheel_right, lifting rear_wheel_left and rear_wheel_right."
      ]
    }
  ]
];
