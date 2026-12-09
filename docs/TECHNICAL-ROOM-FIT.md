# Compare technical-room plan fit

Open synthetic Showcase sheet **Q-211, Technical Room Plan Fit**. The wider and tighter native review regions share the same equipment, orientation, named return inlet and drawing basis. They are not added as occupied spaces. The `technical-room-fit` worked script uses two named native spaces instead.

Use the existing script kit. Declare the model kinds the script needs, including `part`, `space`, and the selected drawing records (`sheet`, `view`, or calibrated `drawing_underlay`).

`documents.technicalRoomFit(ctx, input)` takes one placed `equipmentId`, one common list of `drawingBasisIds`, explicitly selected `inletIds` and `clearanceIds`, and two distinct `{ name, regionId }` choices. Each region is a native space or explicitly outlined `firm:fit_review_region` zone on the equipment's level. Include `zone` in the script's reads for review zones. The report retains the shared model revision, source and type pins, orientation, inlet locations, plan footprint and native clearance envelopes.

The report says `inside_plan`, `crosses_plan`, or `unmeasurable` for each checked item. It detects a notch that crosses an envelope even when all corners lie in the region. The footprint is the existing conservative plan bounding envelope, not exact solid geometry. An open, unmeasured, multi-room or wrong-level region and an absent service envelope never count as a pass. Drawings identify the common basis, not an external-byte verification or automatic scale calibration.

No values are inferred from a standard, and no fit is approved. Clear height, obstructions, access and equipment removal, service routing and code approval remain outside this plan-only report.
