# Synthetic transfer cell: author, park, prove

This is a scratch fixture, not a real plant or permission to move machinery. A native rectangular shuttle moves 2,000 mm to transfer material; a temporary post can intrude mid-stroke. The bays have a real native slab and wall. The slide's visible geometry is placed by normal layout edits. The guide and shoe each name a datum, with different insertion offsets and a 90° local yaw. The parent and child are on different model levels.

- **Author:** the ordinary typed script defines and places the parts, then solves and parks the shuttle at Home. Both datums are serialized on their part types.
- **Reopen:** the ordinary model-file format holds those placed parts/definitions. Keep `workcell.ts` (the relation declaration) beside the model. The model does not persist a relation graph; stock editors do not automatically realign the child after unrelated edits. Apply this layout script to park it again.
- **Check:** `workcells.checkSlide` projects the shuttle to Home without saving and checks the named interval, including both endpoints. A reported interval is relative to the start of the selected traversal, even when reversed. It identifies the tested revision, relation, geometry, and source completeness. `placeSlide` is an ordinary authoring edit, not physical motion, a checked Set button, or permission to move; the author chooses when to stage it.
- **Edit:** a wider body shifts the parked insertion point to keep the shoe aligned. Swapping in a declaratively modeled box of a vendor assembly preserves the anchor if it has the same named frame. This tests an authored stand-in, not imported STEP or vendor graphics. A swapped definition without the requested frame is unresolved, not fitted to origin. Placing physical parent material into the path still reports contact.
- **Trust:** only the synthetic replay host below attests that there are no external links. An unverified inventory is still Not proven and can prevent an earliest-contact claim. Nothing here changes Moves obstacle coverage, supports nonlinear travel, proves assembly sequences, or models real machine clearances.

## Replay

From an installed repo rooted at this patch, use Node 22:

```sh
node --import tsx tools/workcell-replay/verify.ts /path/to/writable/scratch-output
```

The executable uses a real in-memory Model Server and local script runner through `bim_check_output`, `bim_run_script` and `bim_apply_output`. It authorizes synthetic-only edits in a fresh local demo, not in a connected model. It saves/reopens the CLI model-file format, and writes four portable model snapshots plus `workcell-evidence.json`. The controls run both at 0° and with the entire bay transformed through 37°.

To author just the visual fixture via the ordinary local CLI:

```sh
npm run mutiny -- new /path/to/workcell.model.json
npm run mutiny -- run tools/workcell-replay/workcell.ts --model /path/to/workcell.model.json --values '{"action":"author","angle":37}' --apply
```

The stock CLI does not attest a complete linked inventory for arbitrary model files. Its checked path may therefore retain that honest uncertainty; use the separate native-only synthetic replay for exact Clear/Blocked controls.

## Independent interval arithmetic

In unrotated bay axes, Home's shoe is at x=100 and the 400 mm shuttle fills x=100…500. The inserted post fills x=1,640…1,760. Y and Z overlap along that test. Subtract the shuttle's leading x from the post's first face, and its trailing x from the post's last face: contact is `[1640-500,1760-100] = [1140,1660]` mm, with clear endpoints. The expected width-600 interval is `[940,1660]`; the replacement box needs its 30 mm datum offset and gives `[1070,1690]`. At 37°, the round-trip model store rounds world XY to 0.001 mm; the tests allow 0.004 mm receiving comparison, not physical overlap tolerance.

## Saved relation variant (optional, additive)

The commands `set_straight_slider` and `park_straight_slider` store a single relation on its native child. This variant eliminates the companion script on reopen. The original `workcell.ts` still authors a **transient** control with no relationship data. To enable persistence in that synthetic model:

```sh
npm run mutiny -- run tools/workcell-replay/persist-slider.ts --model /path/to/workcell.model.json --values '{"action":"install","angle":37}' --apply
```

On reopen, send only `tools/workcell-replay/read-saved-slider.ts` to the local MCP script runner with `{"child":"shuttle"}`, or call `workcells.checkSavedSlide(ctx, childId)` with complete `reads: { all: true }`. The full relation, its named poses and selected parking pose come from the model, not from the script. Normal edits do not follow the mate automatically. When the rail frame or child insertion changes, the reader reports both the actual and intended positions and no current path. Choose to stage `park_straight_slider` explicitly to realign. This is layout authoring, not a command to operate any equipment.

Keep the saved relationship for valid replacements with the same named frames. A wrong frame remains unresolved. Parent deletion is refused until the user detaches the child (or deletes both explicitly); an imported/restored snapshot with no parent is unresolved. Ordinary/typical copies do not carry the original guide relation. Cycles, chains, duplicate claims to one guide frame, incomplete model reads and unloaded geometry are not allowed to manufacture a checked Clear result. The original unattested CLI still does not certify an empty federation.

## Saved-slider inspector

Select the saved slider's child in the model editor. The Inspector shows the guide/frame, the current parked pose, and the two named poses. **Check travel** is read-only; a new accepted revision discards the old result. The stock browser checks native geometry but does not claim the external inventory is complete, so it can show a witnessed blockage without saying it is the first. It does not claim Clear merely because no linked model is visible.

The card only checks a full acknowledged snapshot, never a pending, preview or disconnected view. **Realign parked pose** is offered when appropriate and runs the existing explicit layout command. It does not scrub, check, or operate a machine. Neither checking nor opening the card saves anything.

To build a portable, WebGL-free replay of the actual card, use the saved synthetic fixture from the persistence evidence:

```sh
node --import tsx tools/workcell-replay/build-inspector-preview.ts /path/to/installed.model.json /tmp/inspector-preview.html
node tools/workcell-replay/verify-inspector-preview.mjs /tmp/inspector-preview.html
```

Open the generated HTML locally if you want to see it in a browser. No network is needed. The HTML has four accepted synthetic snapshots, a stock editor card and a separately labeled native-only proof control. Only that control attests an empty linked inventory. The verifier executes the browser-target bundle in a DOM without a graphics renderer. It is not a screenshot or a deployed app.
