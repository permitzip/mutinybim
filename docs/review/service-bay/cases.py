# SPDX-License-Identifier: Apache-2.0
"""Two hand checks for the service bay pump swap.

Imports nothing from the application. Run: python3 cases.py
Every size and weight is made up. Distances in mm, loads in lb.
"""

BAY_X, BAY_Y = 6096, 4267  # Column lines, 20 ft x 14 ft
PUMP_X, PUMP_Y = 3000, 2200  # Middle of the pump, from column A1

# 1. Footings. Pump B weighs 700 lb more than pump A. The deck carries that to the two beams, and each
# beam to its two columns, by lever arm. So each corner takes its share in x times its share in y.
MORE = 1100 - 400
right, back = PUMP_X / BAY_X, PUMP_Y / BAY_Y
shares = {"A1": (1 - right) * (1 - back), "B1": right * (1 - back), "A2": (1 - right) * back, "B2": right * back}
assert abs(sum(shares.values()) - 1) < 1e-12
for corner, share in shares.items():
    print(f"F-{corner} takes {MORE * share:.1f} lb more")

# 2. Seal access. The pump faces the north wall. Its room starts at its front face.
WALL_FACE = BAY_Y - 200
ALLOWED_MM = 12.7  # The clash report lets 1/2 in. of overlap go
for pump, length, needs in (("A", 900, 800), ("B", 1500, 1200)):
    has = WALL_FACE - (PUMP_Y + length / 2)
    past = needs - has - ALLOWED_MM
    verdict = f"{past / 25.4:.2f} in. short past the 1/2 in. allowed" if past > 0 else "clear"
    print(f"Pump {pump} needs {needs} mm and has {has:.0f} mm: {verdict}")
