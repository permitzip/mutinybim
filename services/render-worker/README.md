# `@permitzip/render-worker`

A stateless worker that traces presentation renders for a MutinyBIM server, on
a platform you choose. Without one, or a
[render machine](../../apps/mutinybim-web/README.md#render-machine), the web
app's own machine makes them.

The web app prepares the scene, splits the render into parts and sends each
part as one request. The worker traces its rows, streams them back and keeps
nothing. The web app puts the rows together and writes the file.

## Choose a platform

`node build.mjs` writes a folder to deploy for each of these:

| Platform | Deploy | Largest scene |
| --- | --- | --- |
| A container: Google Cloud Run, Fly, Railway, Render, Kubernetes, your own computer | `dist/container` | The memory you give it. Cloud Run also takes at most 32 MB in one request, packed. |
| AWS Lambda Web Functions | `dist/container/server.mjs`, which reads `AWS_LAMBDA_HTTP_ENDPOINT` | 2 GB of memory. AWS doesn't say how large a request may be. |
| Cloudflare Workers, paid plan | `dist/cloudflare` | About 550,000 triangles: an isolate has 128 MB |
| Vercel Functions | `dist/vercel`, at `/api/render` | 4.5 MB packed, about 500,000 triangles |
| Bun or Deno on your own computer | `dist/worker.mjs` | The computer's memory |

`dist/worker.mjs` is a plain `export default { fetch }` with no imports, so
other platforms that take one can run it too.

For scale: a small pavilion is 5,000 triangles and packs to 0.1 MB. The
Showcase's 3D views have 0.9 to 1.1 million triangles and pack to 7 to 10 MB,
so they need a container. Lambda has the memory, but try such a view there
first. No worker takes more than 3 million
triangles or 64 MB packed. A scene too large for a worker is refused in words,
and nothing is rendered.

Tracing takes about 155 bytes a triangle and 24 a vertex, 182 a triangle on a
typical view, and Node another 120 MB. Each process traces one part, so a
container needs that much for each of its processors: 300 MB for a view of a
million triangles. By default it takes its memory limit, shares it among its
processes and refuses a scene that needs more. Where a container has a memory
limit and no processor limit, as Kubernetes allows, set
`MUTINYBIM_RENDER_PROCESSES`, or it shares that memory among the whole node's
processors. The 120 MB is for Node 22, which the image uses. Node 24 keeps a
finished scene for longer, so there set `MUTINYBIM_RENDER_MEMORY_MB` to half of
what is left.

Platform limits were read from their documentation on 2027-01-01.

## Set it up

Make one secret and give it to both sides. Never commit it. From the
repository's root, after `npm ci`:

```sh
node services/render-worker/build.mjs
openssl rand -hex 32
```

On the worker:

| Setting | Meaning |
| --- | --- |
| `MUTINYBIM_RENDER_SECRET` | The shared secret. Required. |
| `MUTINYBIM_RENDER_SECRET_PREVIOUS` | The secret before it, accepted while you replace it. |
| `MUTINYBIM_RENDER_MEMORY_MB` | The most memory a scene may take. Default with `dist/container/server.mjs`, in a container or not: each process's share, less 120 MB. `dist/cloudflare` sets 96. Elsewhere there is no limit but the platform's. |
| `MUTINYBIM_RENDER_PROCESSES` | `dist/container/server.mjs` only: parts traced at once. Default: one per processor. |
| `PORT`, `HOST` | `dist/container/server.mjs` only, though Bun reads `PORT` too. Default: 8080 on every address. |
| `MUTINYBIM_BUILD` | This worker's commit. Default: the one `build.mjs` built from, or none outside a Git checkout. |

On the web app, `MUTINYBIM_WEB_RENDER_TYPE=worker` with
`MUTINYBIM_WEB_RENDER_URL`, `MUTINYBIM_WEB_RENDER_SECRET` and, for more or
fewer requests at once, `MUTINYBIM_WEB_RENDER_PARALLEL`. Restart it. Its
start-up log then says `render worker at <host>`.

Deploy the worker from the same commit as the web app. Two commits may trace a
view differently, so a web app that knows its own commit is refused by a worker
from another. The web app knows its own from `MUTINYBIM_BUILD`: set that, or
build the web app's image with
`--build-arg MUTINYBIM_BUILD="$(git rev-parse HEAD)"`. The worker has the commit
`build.mjs` ran in. Outside a Git checkout, set `MUTINYBIM_BUILD` when you run
`build.mjs`. Every new version of the app then needs its worker too. If either
side has no commit, nothing compares them, and the web app's log says so once
a worker takes a render.

Ask for as many parts as the worker has processors, or as many as you want
instances on a platform that starts one per request. Each part first indexes
the whole scene, 1.3 s for a million triangles and 3.4 s for 2.4 million. A
part that finds the worker busy waits and sends the scene again. So for one
process, such as Bun or Deno, set `MUTINYBIM_WEB_RENDER_PARALLEL=1`.

### Container

```sh
docker build -t mutinybim-render-worker services/render-worker/dist/container
docker run -p 8080:8080 -e MUTINYBIM_RENDER_SECRET mutinybim-render-worker
```

On Cloud Run, set `--concurrency` to the number of processors and `--timeout`
to 300. On Fly, use performance processors: a shared one slows to a sixteenth
after its burst.

### AWS Lambda Web Functions

Package `dist/container/server.mjs`. Set `AWS_LAMBDA_NODEJS_ENTRYPOINT` to
`server.mjs`, `timeoutSeconds` to 300 (the default 30 cuts long renders short)
and `maxConcurrencyPerEnvironment` to 2, one for each of its processors.

### Cloudflare Workers

```sh
cd services/render-worker/dist/cloudflare
npx wrangler deploy
npx wrangler secret put MUTINYBIM_RENDER_SECRET
```

Cloudflare may send several requests to one isolate, which traces one part at a
time. If renders are slow, set `MUTINYBIM_WEB_RENDER_PARALLEL=1`.

### Vercel

```sh
cd services/render-worker/dist/vercel
npx vercel deploy --prod
```

Add `MUTINYBIM_RENDER_SECRET` in the project's settings first, and turn off
deployment protection for it: the web app can't sign in to Vercel. Requests
without the secret are refused.

### Bun or Deno

```sh
PORT=8080 bun services/render-worker/dist/worker.mjs
deno serve --allow-env --port 8080 services/render-worker/dist/worker.mjs
```

Both read `MUTINYBIM_RENDER_SECRET` from the environment.

## What to expect

- **The picture.** On the web app's version of Node and kind of processor, it is
  the file the web app would make itself, byte for byte. We have not compared
  Arm, which Lambda uses, with x86. Deno, Bun and Cloudflare round `Math.sin`
  and its like differently, so on some large scenes a few pixels' noise differs:
  up to 33 of 57,600 in our tests.
- **A worker that stops.** The web app keeps the rows that arrived and asks
  again for the rest. If none arrive for about a minute, the render is refused in
  words, or made on the web app's own machine if `MUTINYBIM_WEB_RENDER_FALLBACK`
  is `local` and no rows had arrived. A proxy in front of the worker must pass
  its answer on as it is written: one that holds it back for 45 s looks like a
  worker that stopped.
- **A busy worker.** A worker traces one part at a time and answers 503 to the
  next. The web app waits and sends the part again, for as long as the render may
  take. That holds too when another worker at the same address never answers.
- **Time.** The web app keeps it, and hangs up at 180 s. A worker stops
  tracing once its platform tells it so, or stops reading its answer. Where the
  platform does neither, it traces its part to the end.

## What crosses the internet

Triangles, materials, cameras and light, compressed. That is the building's
shape, so choose a platform you would trust with it. No names, properties or
other model data are sent. The worker stores nothing and logs nothing about a
render. Your platform may log each request's address, time and size;
`dist/cloudflare` turns that on.

The web app connects only with TLS 1.3, AES-256 and a post-quantum key exchange
(`X25519MLKEM768` or `SecP384r1MLKEM1024`). On its side that takes Node 22.20 or
later in version 22, or Node 24.5 or later. When either side can't, the render
is refused in words, or made on the web app's own machine if
`MUTINYBIM_WEB_RENDER_FALLBACK` is `local`.

Plain `http://` is refused except on the same computer or a private network: a
private IP address (not an IPv4 one written as IPv6), a name without a dot, or
one that ends in `.localhost`, `.internal`, `.local`, `.svc` or `.flycast`. It
goes by the name and doesn't check where it leads, so make sure such a name
stays inside your network.

Every request and every batch of rows is signed, and so is a refusal once the
worker knows who asked. See [docs/CRYPTOGRAPHY.md](../../docs/CRYPTOGRAPHY.md).

`GET` on the worker's address answers without a secret, for health checks:
`{ "ok": true, "service": "mutinybim-render-worker", "protocol": "…" }`.
