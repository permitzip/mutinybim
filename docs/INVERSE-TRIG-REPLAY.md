# Live replay of inverse-trig part formulas

On December 7, 2026, a fresh `showcase-demo` served sheet **G-439 · Inverse Trig Part Formulas**. With y held at 1, changing x from 1 to −1 turned the ray from upper right to upper left. The rendered labels read `atan2(1, 1) = 45°` and `atan2(1, -1) = 135°`. Both the rays and the labels read the placed parts’ computed bearing.

| Live MCP step | Observed result |
| --- | --- |
| Discover | `bim_script_reference({})` listed `inverse-trig-part-formulas`. Requesting it by name returned the exact [example source](../packages/bim-script/examples/inverse-trig-part-formulas.ts). |
| Check and preview | `bim_check_output` returned zero findings. `bim_run_script` previewed five creates on revision 1931. Both new instance IDs were absent before and after preview. The dev server recorded zero commits. |
| Apply | `bim_apply_output` received the preview’s unchanged `apply_with.args`. It saved the type, two instances, a filtered schedule and a provenance note in one commit. Revision advanced to 1932 with zero rejections. |
| Read back | A new MCP client queried both instance IDs with `bim_query_elements` and returned their evaluated parameter values at revision 1932. |

| Saved instance ID | `atan2(y, x)` | `asin(0.5)` | `acos(0.5)` | `atan(1)` |
| --- | ---: | ---: | ---: | ---: |
| `inverse-trig.atan2-q1` | 45° | 30° | 60° | 45° |
| `inverse-trig.atan2-q2` | 135° | 30° | 60° | 45° |

Values are shown to the nearest degree. The raw unary readback was 30.000000000000004 and 60.00000000000001. The retrieved source digest was `sha256:7c62065f1e48d8c724f159d65beeb26b84a7e0faf5b629219726d3ed5d38f4c5`. This preview returned output hash `sha256:381074e260c02ceb78aa3f83a7abf0b377a53d754acc1a8eb8c5c4def55a6965`.

## Repeat the checks

```sh
npm run example -- inverse-trig-part-formulas
npm run docs:check
npm test -- --runInBand --runTestsByPath packages/bim-sync/__tests__/parts-older-page-protocol.test.ts
```

For the live replay, start the Showcase and MCP in separate terminals.

```sh
BIM_DEV_BIND_HOST=127.0.0.1 BIM_DEV_PORT=3216 BIM_DEV_SHOWCASE_COPIES=0 BIM_DEV_SHOWCASE_PROPOSALS=0 npm run demo:showcase
```

```sh
node packages/bim-mcp/bin/mutinybim-mcp.mjs --http --host 127.0.0.1 --port 3346 \
  --model-server ws://127.0.0.1:3216/sync --model showcase-demo --approve auto
```

Connect an MCP client to `http://127.0.0.1:3346/mcp`. Request `bim_script_reference({ example: "inverse-trig-part-formulas" })`, preview the returned source against `model_id: "showcase-demo"`, and pass that run’s apply arguments back unchanged. Query the two IDs in the table from a new session. The dev server’s `/metrics` endpoint reports the revision and commit count at each step.
