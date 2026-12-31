# Inspect a room field report

A field report is a portable copy of one reviewed CFD study. Compare its model, room, case and revision with the current project before using it. The report has no model connection and cannot check for later changes. A downloaded copy can still be read after access changes. Keep it with the other protected study results.

## Read a section

- Start with the **XZ** section and move the Y slider to a cell layer. Switch to **YZ** for a side section or **XY** for a plan. Coordinates are in model metres, increasing right and up. The location label gives the absolute position of the layer center. The outline is the rectangular simulation domain. It contains only the geometry represented by the solver.
- Choose **Air temperature** in °C or **Air speed** in m/s. Each scale stays fixed across all frames and sections of this study. Temperature runs from the coolest to warmest cell. Speed runs from zero to the maximum magnitude of the full XYZ velocity. For a uniform field the endpoints can coincide. Check both endpoints when comparing separate reports.
- Drag the time slider or use its arrow keys to visit saved frames. The time in seconds is the solver clock. Playback starts at the first saved solution. There is no invented starting frame. **Interpolated** labels a display time between solves. Press **Play** to advance and **Pause** to inspect. The speed selector changes playback only.
- Click the section or focus it and use the arrow keys. Read the selected model position, air temperature, three velocity components and speed. White dots mark occupied points in this layer. Select a point by ID to jump to the layer containing it. The reader uses that point's containing cell, so its requested coordinates can differ from the cell center.
- Select a terminal or opening band to inspect a cut through its center. Only faces intersecting the section are marked. A bright accent marks inflow, a pale mark shows outflow, and gray shows zero flow. The boundary list gives flow magnitude in L/s, inlet temperature in °C when provided and effective opening fraction as a percentage. Low and high opening bands may have opposite flow directions. Outdoor air in kg/s is the supplied system's outdoor component. It is already included in the conditioned supply.

## Read the limits

Temperatures are stored in kelvin. Velocities are stored in m/s and terminal volume flows in m³/s. The reader uses the actual spacing of each graded axis and the solver's X-fastest cell order. On an internal face the cell on the increasing side owns the point, as in occupied sampling. At a saved time the inspector returns the cell value. Between frames it linearly interpolates temperature and each velocity component, then calculates speed. Boundary settings are held over the interval ending at the next saved frame. Boundary changes can therefore coincide with a gradual change in the displayed interior field.

The color map interpolates cell scalars bilinearly between centers, clamps to the outermost centers near walls and uses a bounded raster. For numerical comparisons read the cell values at solved times. The arrows use a midpoint step in the section's projected velocity field. They are reseeded as they age or leave the section. Direction indicates projected motion. Arrow length is capped for readability. These markers cannot establish a three-dimensional trajectory, outdoor-air source, contaminant clearance or occupant exposure. Fast events between saved frames can be missed. Increase sampling frequency and rerun within the study budget if needed.

## Data and safety

Only a successful, qualified host study can release fields through the operator command. The report projects the selected metadata, occupied locations, boundary settings and accepted cell fields. It excludes model elements, credentials, solver files and approval records. Use the operator's JSON results for heat balances, convergence checks and diagnostics. Before sharing, check the identifiers and exact coordinates in the report.

The operator report requires 2–256 frames with increasing times, at most 50,000 cells per frame and at most 500,000 samples across the window. The renderer accepts up to 128 occupied points and 64 terminal or opening records per frame. It embeds the data separately from executable code. No network requests, external fonts, browser storage or solver installation are needed to inspect the file. The content policy permits the embedded styles and playback module by hash. It cannot authenticate an edited copy.

Run the numerical, geometry, validation and offline output tests from the repository root.

```sh
node --import tsx --test tools/room-cfd/field-report.test.mjs
```

## Prepare and release a playback

1. The agent runs `room-exchange` for the current space and sets
   `playbackFrames` to a positive number of saved frames per interval.
   Zero in the example omits the option. In a direct call to
   `thermal.planRoomExchange`, omit it to leave capture disabled.
   For example, 20 frames over one 60 s interval with 1,000 base steps
   writes the final run every 100 refined steps, from 3 s through 60 s.
2. Review the timetable, model revision, release scope and number of
   samples. The protected case must independently specify the same
   `playbackFrames`. The request needs 1–32 frames per interval dividing
   twice the base step count, 2–256 frames overall and at most 500,000
   cell samples. Use a single room. Follow [operator review](room-review.md).
3. The operator can request a private offline copy in a local terminal.
   Use a fresh destination with restricted access. Redirect only stdout.

```sh
umask 077
node --import tsx tools/room-cfd/room-review.mjs plan.json current.json --html > study.html
```

Without `--html`, approved playback data is included in the normal JSON
under `result.playback`. The operator must approve the fingerprint even
for HTML. The worker retains only converged trial fields from the last
refinement. The report requires qualification and a current case at
release. The time axis starts at the beginning of the selected solver
window, with the first sample after one output interval. There is no
fabricated initial frame. A window with an invalid clock, failed trial,
failed sensitivity check or stale authorization cannot produce HTML.

An exported report contains identifying project data. It remains a
snapshot after release. Keep it private, check the revision and discard
it when conditions change. Local copies cannot be revoked.

## Replay in the Mutiny 3D model

Ask the agent to prepare a `room-exchange` plan with `playbackFrames` and review the model, branch, room, case and output scope. On the protected host select the viewer export instead of HTML.

```sh
umask 077
node --import tsx tools/room-cfd/room-review.mjs plan.json current.json --viewer > room.json
```

The operator confirms the fingerprint in the terminal. The host checks qualification and rechecks authorization before writing a compact snapshot. Transfer this file only to authorized recipients. It contains coordinates, identifiers and solved values. Its geometry binding detects accidental mismatches and cannot authenticate an edited file. Confirm the source and branch independently.

In **Thermal & Loads**, open **Room CFD in 3D** and select the file. Check the displayed case and revision. Choose **Show in 3D** and **Frame room**. Orbit, step through solved frames or press Play. Arrows use the actual graded cell centres in model coordinates. The overview selects at most ten locations per axis for readability. Length is fixed. Blue to red spans the speed or temperature range across all saved frames. Occupied probes use the full resolution and indicate the requested location. Boundary flows include any mixed outdoor component exactly once.

The overlay stays local to this editor session. It never changes the model, sheet or solver settings. Closing it or changing project revision unloads the file. The host cannot revoke an already downloaded copy. Discard outdated files and re-run after edits.

Choose **Show particles** to follow short paths through the velocity fields. Press Play to advance. On a supporting graphics device the viewer integrates temporary markers on the GPU. The velocity at a marker is interpolated between physical cell centres and saved times. Blue is slow and red is fast relative to this study. Markers restart and can be visible through walls. Probe and port readings remain tied to solved frames. Use a separate scalar transport study for source attribution. **Show arrows** restores the sampled direction and temperature view.
