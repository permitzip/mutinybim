# Compare a reviewed room with field measurements

Use this offline check on an authorized host. The agent proposes a study
through the [existing script and review workflow](room-review.md). A person
checks the case and decides whether to run it. The comparison has no model
write or field publication path. A separate person or team can reproduce
the comparison with a different room and instruments.

## Before the run

1. Choose the operating period, independent instruments, acceptable errors
   and comparison method before inspecting the results. Reserve observations
   that were not used to fit loads, controls or inlet profiles. Confirm sensor
   calibration, response time, uncertainty and units.
2. Match the as-built geometry, terminal areas, diffuser directions, measured
   supply and return flows, supply temperature, outdoor air fraction, opening
   states, loads, weather and solar exposure. Check initial conditions.
   CFD starts with still air. A running system can have a different history.
3. Confirm the calendar day, time zone, clock offset and daylight saving
   convention against the case. A design day alone cannot establish a match.
   Keep this provenance with the raw data in private storage. The reduced
   file below contains only the study start minute and elapsed seconds.
   The numerical checks cannot detect a wrong building or wrong calendar day.
4. Have the host include sensor locations as explicit occupied points in
   the approved snapshot. Use metres from the room's lower bounding corner
   along the model axes. Resolve obstructions and duplicate locations before
   review. The match allows one micrometre per axis for sensor coordinate
   rounding. Each match must be unique. Do not snap a sensor to the nearest
   default probe.
5. Align one independent observation with each one-minute interval end.
   Check sampling and averaging conventions. A time average of instantaneous
   speed can differ from the magnitude of the mean velocity predicted by RANS.
   Keep missing readings visible. Never fill gaps with predictions or replace
   a rejected trial with a core-grid result.

## Input and use

This synthetic example has one local probe and an optional room-wide
humidity observation. Temperature uses kelvin, speed uses metres per second
and relative humidity uses percentage points. Give absolute instrument
uncertainties in those units. Keep sensor names, project identifiers and
timestamps out of the reduced data.

```json
{
  "startMinute": 240,
  "probes": [{
    "localM": [1, 2, 1],
    "uncertaintyK": 1,
    "uncertaintyMps": 0.1,
    "readings": [
      {"endS": 60, "airK": 296, "speedMps": 0},
      {"endS": 120, "airK": 293, "speedMps": 0.25}
    ]
  }],
  "zoneHumidity": {
    "uncertaintyPct": 2,
    "readings": [
      {"endS": 60, "relativeHumidityPct": 48},
      {"endS": 120, "relativeHumidityPct": 53}
    ]
  }
}
```

In the trusted host, retain the live job from `reviewedExchange` and use
the same plan, authorized current reader and extended-run setting. Continue
the existing cancellation and access checks. Never accept a saved job from
a client. After the job settles, run this check before discarding it.

```js
import { load } from "./room-review.mjs";
import { roomSnapshot } from "./reviewed-exchange.mjs";
import { compareRoomObservations } from "./room-observations.mjs";

const data = load("observations.json", 2_000_000);
const report = compareRoomObservations(job, () => roomSnapshot(plan, current, extended), data);
```

Keep the report private too. Even without names, the signed bias and a
known simulation value can reveal an observation for a single interval.
Never include the report in published playback or shared logs.

The helper rejects incomplete or stale studies, mismatched clocks and
missing or ambiguous probe positions. It reports each probe in input order,
the maximum distance to its cell centre and a count of unmeasured probes.
Use zone humidity only with an independently established room average.
The model has no spatial humidity field.

## Interpretation

For each channel subtract measured from predicted. Report the mean error
(bias), mean absolute error (MAE), root mean square error (RMSE), maximum
absolute error and count beyond instrument uncertainty. For errors of −1 K
and +3 K, bias is +1 K, MAE is 2 K, RMSE is √5 K and the peak is 3 K.
One sample exceeds ±1 K. Instrument uncertainty alone is insufficient to
decide design adequacy. Check each location against its intended use,
review spatial resolution and boundary uncertainty and record any limitations
before a human decides on release.

Run `node --import tsx --test tools/room-cfd/room-observations.test.mjs`
to verify the arithmetic and refusal cases. All repository readings are synthetic.
