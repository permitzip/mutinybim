# @permitzip/bim-script-runner

Runs one MutinyBIM script in a fresh process with the kit's caps (1 GB of
memory, 30 s, 2 MB of output) and prints one result. Build and deploy the entire output directory
(`src/build.ts`):

- `script-runner.cjs`: reads one request file, starts the script as a fresh
  child process with an empty environment and Node's permission model, and
  prints one JSON line;
- `script-child.cjs`: loads the kit, kernel and add-ons from `script-child.cjs.bundle`.
  The optional `script-child.cjs.cache` holds V8 code from initializing that bundle
  before any script runs. Keep it as trusted and read-only as the bundle.
  V8's `cachedDataVersionTag()` determines which CPU features and flags affect
  reuse. Changing the heap limit can change that tag on some Node versions.
  If the tag, Node version, architecture or bundle differs, or V8 rejects
  the cache, the child compiles the bundle itself.
  The bundle also carries the solid geometry engine, so a script's clash checks
  read modeled parts as the host's do. A script can't reach the engine itself.

`script-child.cjs.bundle` holds a second, much smaller program that answers
script-reference lookups (`--discovery`). It carries the reference's text and a
catalog of the kernel's commands and the add-ons' rows, and none of their code,
so a lookup uses little of its 128 MB. A local runner building its own checkout
with the default configuration reads the catalog from the kit already loaded
by the host, unless a bundled file changed after that process started. Other
builds, including those with opt-in add-ons, ask a separate copy of the bundled
kit. The build writes both programs to one file, so a lookup can't describe a
different kit.
A lookup that names an add-on or version the catalog lacks is refused in the
same words as a run.

Four ways to run them:

| Runner | Where | For |
| --- | --- | --- |
| `LocalScriptRunner` | A fresh Node process on this computer | Your own scripts only. Node can't deny a process the network. |
| `ContainerScriptRunner` | A fresh sealed container per run (Docker) | Any host that runs other people's scripts. |
| `FreshMachineScriptRunner` | A new machine per run at a hosting provider, such as Vercel Sandbox | A host that can't run Docker itself. |
| The hosted app's box (`apps/mutinybim-web/src/script-sandbox.ts`) | bubblewrap on the hosted server | The hosted app. |

`LocalScriptRunner`, `ContainerScriptRunner` and `FreshMachineScriptRunner`
implement `ScriptRunner` from `@permitzip/bim-script`. The tests of the last
two run the kit's conformance suite (`runRunnerConformance`) against them.

## The sealed container

### Build the image

From the root of the checkout:

```bash
docker build -f packages/bim-script-runner/Dockerfile -t mutinybim-script-runner .
```

The image is `node:22-bookworm-slim` with npm, npx, corepack and yarn removed,
plus the runner files in `/runner`, owned by root and read-only. It runs
as user 65534 (nobody). Nothing else from MutinyBIM goes in: the build stage
that bundles the files is thrown away.

Rebuild it whenever the kit, kernel or an add-on changes: the image carries
its own copy of them.

### Run scripts in it

```ts
import { ContainerScriptRunner } from "@permitzip/bim-script-runner/container";

const runner = new ContainerScriptRunner({
  image: "mutinybim-script-runner", // the default
  cliPath: "docker",                // or "podman", or a full path
});

const ready = await runner.availability();
if (!ready.ok) throw new Error(`scripts are off: ${ready.reason}`);
const result = await runner.run({ source, scriptHash, values, slice });
```

Each run writes the request to a file, starts a new container with that
file mounted read-only, reads the one result line, and removes the file.
The file goes in a folder made for that run inside `workDir` (default: the
system's temporary folder), readable only by the account running it, and
removed with it. The account needs to be able to use `docker` without sudo.

Options the runner can't use don't throw: `availability()` gives the
reason, and every run is refused with it. That covers an empty `cliPath` or
`image`, `limits` above the kit's contract, a `pidsLimit` outside 1 to 4096,
and a work folder whose path holds a comma.

The image is never pulled. The check before the first run notes the image's
ID, and every run starts that ID, so a rebuilt tag takes effect with a new
runner (restart the host), never in the middle of one. If that image is
removed (a rebuild, then a prune), the run that finds it gone says so, and
the tag is checked again before the next run.

The tool server uses it with `--runner container`:

```bash
node packages/bim-mcp/bin/mutinybim-mcp.mjs --runner container
node packages/bim-mcp/bin/mutinybim-mcp.mjs --runner container --runner-image mutinybim-script-runner:test
```

`mutiny mcp <file>` takes the same flags. The server starts whether or not
the container can be used. If it can't, the server logs the reason, and
every script is refused with it. Scripts never fall back to the local
runner.

CI tests the runner with Docker. Podman takes the same flags through
`cliPath`, but it isn't tested, and with `--read-only` it adds writable
mounts of its own, which the check refuses.

### What seals it

`containerArgs()` builds the `docker run` arguments, and a test checks every
flag:

| Flag | Effect |
| --- | --- |
| `--network none` | Only the loopback interface. Nothing inside can reach the internet, the host or other containers. |
| `--read-only`, `--tmpfs /tmp:…,noexec,size=16m` | The root file system can't be written. /tmp is small, in memory and can't run programs. |
| `--ipc none` | No /dev/shm (Docker otherwise mounts a writable 64 MB one) and no shared memory with other containers. Docker still mounts a /dev/mqueue of the container's own; Node can't put data in it, and it goes with the container. |
| `--cgroupns private` | The container's own cgroup files, where the check reads its process and memory caps, whatever the daemon's default. |
| `--mount type=bind,…,target=/request.json,readonly` | The one mount: the run's request, read-only. If the file is missing the run fails, instead of Docker making a root-owned folder in its place. |
| `--user 65534:65534` | Nobody. |
| `--cap-drop ALL`, `--security-opt no-new-privileges` | No Linux capabilities, and none can be gained. |
| `--entrypoint /usr/bin/env … -i` | An empty environment. Docker would otherwise set PATH, HOSTNAME and HOME. |
| `--memory`, `--memory-swap` | The whole container: the script's cap plus 512 MB for the runner, no swap. |
| `--pids-limit 64` | Processes and threads. |
| `--ulimit cpu=…,nofile=256,core=0` | CPU seconds (the wall-clock cap plus 15 s), open files, no core dumps. |
| `--pull never` | Only the image built here runs. |
| `--log-driver none` | The daemon keeps no copy of what the script printed (the person's model output). |

Inside the container the runner adds Node's permission model (no file
writes, no child processes, no worker threads, no addons) and runs the
script in a context holding only the kit.

### The check before the first run

`availability()` starts one container with the same flags and runs a short
check in it. Scripts are refused, with the reason in words, if the container:

- has a network interface other than loopback, or reaches 1.1.1.1;
- can't read its mount table, has a writable mount other than /tmp (the
  root and the request included), or can write a file anywhere it tries:
  the usual folders, /dev/shm and every mount;
- sees any environment variable;
- runs as root or as the user running `docker`;
- keeps any Linux capability, or can gain privileges;
- has no system-call filter (`Seccomp` in `/proc/self/status` isn't 1 or
  2, as with `--security-opt seccomp=unconfined`). A sandboxed runtime such
  as gVisor may report this line differently; it hasn't been tested;
- runs with a higher process or memory limit than it was started with (the
  kernel's own numbers, from the container's cgroup);
- can't see the runner or read its request.

A failed check is tried again after `recheckAfterMs` (default five
minutes). A passing check holds for the life of the runner: after you change
the container engine's settings, restart the host so the container is
checked again. A missing image, a missing `docker` command and a daemon this
account can't reach each say what to do.

### Limits and results

| What happened | `code` |
| --- | --- |
| The script used more than its memory cap (V8 stopped it), or the kernel killed it or the whole container for memory. A container killed from outside (`docker kill`, a daemon restart) exits the same way and reads as this too | `cap_memory` |
| The script ran past the wall-clock cap | `cap_time` |
| The output was larger than the output cap | `cap_output` |
| The kernel refused an edit | `step_refused` |
| The script threw | `script_error` |
| The container didn't start, didn't answer within the wall-clock cap plus 20 s, or answered with something that isn't a result | `runner_error` |

A container that doesn't answer in time, or answers with more than the
output cap plus 64 KB, is removed with `docker rm -f`, which also takes one
that was created and never started. So is one that answers and hasn't exited
5 s later, and one whose `docker run` fails after it answered. A removal
that fails, or takes over 15 s, is logged, and never keeps the host's process
running.

Each run starts a new container, which adds about a second to a run. The
runner doesn't queue runs: a host that serves many people limits how many
run at once and how many each person may have waiting, as the hosted app's
box does.

### Tests

```bash
npx jest packages/bim-script-runner
```

`__tests__/container-runner.test.ts` checks the flags, the check's verdicts
and how answers become results, with a stand-in for `docker`.
`__tests__/container-sealed.test.ts` runs the real image: no network, no
writes, no settings, nobody, and a part script end to end. For the network
it starts a test server in a container on Docker's default network and shows
a container with a network reaches it. Then it runs a script that leaves the
kit's context and takes the process's own `fetch`: through
`LocalScriptRunner` it reaches the server, and through the container it
can't. (On Node 25 and later, Node's permission model also denies the local
runner's child the network, so there the local run fails with
`ERR_ACCESS_DENIED` after the script already has `fetch`, and the test checks
for that instead.) The kit's conformance suite passes against the same server. It runs on
Linux when `docker info` works and the image is built, and is skipped
otherwise. It runs the machine-per-script runner the same way. CI builds the image and sets
`MUTINYBIM_SCRIPT_CONTAINER=required`, so there a missing image fails the
test. `MUTINYBIM_SCRIPT_RUNNER_IMAGE` tests another tag.

The test runs whatever image is tagged on your machine. After you change the
kit, the kernel or an add-on, rebuild the image before you trust its result.

## A new machine for each script

For a host without Docker or bubblewrap, such as a serverless one. A hosting
provider starts a machine from the same image for each run, and the machine
ends with the run:

```ts
import { Sandbox } from "@vercel/sandbox"; // version 5; your host's own dependency
import { FreshMachineScriptRunner } from "@permitzip/bim-script-runner/fresh-machine";
import { vercelSandboxes } from "@permitzip/bim-script-runner/vercel-sandbox";

const runner = new FreshMachineScriptRunner({
  id: "vercel-sandbox",
  start: vercelSandboxes(Sandbox, { image: "mutinybim-script-runner:<tag>" }),
});
```

Push the image to your Vercel Container Registry first. Give it a new tag for
each build, and make a new runner when the tag changes: the check below
covers the image it ran on. To use the runner in the hosted app, pass
`scripts: scriptMachineScripts(runner, { where: "on a new machine for each script (no network; 1 GB, 30 s, 2 MB)" })`
to `createApp` (both in `apps/mutinybim-web/src`, `script-sandbox.ts` and
`app.ts`). Assistants are told `where`. Keep the standard limits there: the app's
message for a script that hits one always names 1 GB, 30 s or 2 MB. That keeps the
app's own turns: one run at a time for each person and two at once, counted
separately in each running copy of the app. A turn ends when its answer does:
a machine that is slow to stop may still be running when the next one starts.

**Nobody has tried this on Vercel.** The adapter matches the types of
`@vercel/sandbox` 5.4.1 and passes the conformance suite with Docker
containers standing in for Vercel's sandboxes. Before other people use it, call
`availability()` on your account and run the conformance suite there.

Each run:

1. Starts a sandbox with `networkPolicy: "deny-all"`, which also blocks DNS,
   and `persistent: false`, so Vercel keeps no copy of its disk. If Vercel
   reports any other network policy, the sandbox is told to stop and the run is
   refused at once. If the host stops before that, the sandbox, which holds
   nothing of the person's, ends at its own time limit.
2. Writes the request to `/tmp/request.json`. Nothing of the person's goes in
   a command, because Vercel can store those.
3. Runs the runner as user 65534 with no capabilities, no way to gain any and
   an empty environment. A machine that already ran something is refused.
4. Reads the one result line and stops the sandbox, also after a failure. The
   answer waits up to 5 seconds for that, because a serverless host may freeze
   once it has answered. The first run also waits for the checked sandbox to
   stop, up to 5 seconds more. If the host stops first, the sandbox ends at its own
   time limit, within 3 minutes.

`availability()` checks one machine before the first run. Scripts are refused,
with the reason, if that machine reaches 1.1.1.1, an IPv6 address or the address
clouds keep a machine's credentials at; can look up `example.com`; sees an environment
variable; isn't nobody; keeps a capability or can gain one; has less than 90%
of the script's cap plus 512 MB; or can't see the runner or its request.
Later machines aren't checked again. Each one still drops its privileges and
environment itself, and the Vercel adapter reads each one's network policy.
Unlike the container check, it doesn't look for writable folders or a
system-call filter: the machine is used once and must be isolated by its
provider, as a microVM is.

**Another provider** needs one function, a `StartScriptMachine`: start a new
machine with no network, write a file on it, run a command and end it. Turn off
private networks and DNS too. Neither the check nor `runRunnerConformance` can
see a private network, or a DNS server that answers "no such name", and a
script can send data out in the names it looks up.
Run that suite, and the escaped script in `__tests__/container-sealed.test.ts`
against a server on your own network. Don't use a service that keeps a machine for the
next request, as AWS Lambda does: one person's run could then find another's.

## Rebuilding a runner

You can build into a folder that is in use, even with two builds at once. Each build works in its own
`.script-runner-build-…` folder inside the output folder and then moves all its files into place, one
build at a time. The last build to finish wins, and its scripts, lookup catalog and add-on list belong
together. Deploy the full folder after the build returns successfully. Each of the five output paths
must be absent or a regular file. Move symbolic links and other file types aside before rebuilding.

A failed build leaves the files that were there. If one of the new files can't be moved, the ones
already moved are put back. Build again before you use the folder if a build says it couldn't put the
old files back, or was killed while it moved files, which takes milliseconds: the folder may then hold
files from two builds. The next build deletes the working folder a killed one left once it is an hour
old, and nothing else.
