/**
 * Script machines on Vercel Sandbox: a new microVM for each script, with its
 * network off, from the runner image in your Vercel Container Registry.
 * Pass the `Sandbox` class of `@vercel/sandbox`, which your host installs;
 * this package doesn't depend on it (see "A new machine for each script" in
 * the README):
 *
 *   new FreshMachineScriptRunner({ id: "vercel-sandbox", start: vercelSandboxes(Sandbox, { image: "mutinybim-script-runner:<tag>" }) });
 */
import { Writable } from "node:stream";
import type { StartScriptMachine } from "./fresh-machine";

/** The part of a `@vercel/sandbox` 5 session this uses. A session is one microVM: unlike its sandbox, it never moves to another. */
export interface VercelSession {
  readonly networkPolicy: unknown;
  writeFiles(files: { path: string; content: string; mode?: number }[], options?: { signal?: AbortSignal }): Promise<void>;
  runCommand(params: { cmd: string; args: string[]; stdout: Writable; signal: AbortSignal; timeoutMs: number }): Promise<{ readonly exitCode: number }>;
  stop(): Promise<unknown>;
}

export interface VercelSandbox {
  currentSession(): VercelSession;
  stop(): Promise<unknown>;
}

/** The `Sandbox` class of `@vercel/sandbox` 5. */
export interface VercelSandboxes {
  create(params: { image: string; networkPolicy: "deny-all"; persistent: false; resources: { vcpus: number }; timeout: number }): Promise<VercelSandbox>;
}

/** Vercel gives a sandbox 2 GB of memory for each vCPU. */
const MB_PER_VCPU = 2048;

/** `image`: the runner image in your registry. `vcpus`: more than the memory needs (default: what it needs, 1 for the full 1 GB script). Vercel takes 1 or an even number. */
export function vercelSandboxes(sandboxes: VercelSandboxes, options: { readonly image: string; readonly vcpus?: number }): StartScriptMachine {
  return async ({ memoryMb, lifetimeMs }) => {
    // No signal: the client would forget a sandbox it had already asked for, and nobody could stop it.
    const sandbox = await sandboxes.create({
      image: options.image,
      // The default is the whole internet.
      networkPolicy: "deny-all",
      // The default keeps a snapshot of the disk, with the request on it, after the sandbox stops.
      persistent: false,
      resources: { vcpus: Math.max(options.vcpus ?? 1, Math.ceil(memoryMb / MB_PER_VCPU)) },
      timeout: lifetimeMs,
    });
    let session: VercelSession;
    try {
      session = sandbox.currentSession();
      if (session.networkPolicy !== "deny-all") throw new Error(`Vercel started a sandbox whose network policy is ${JSON.stringify(session.networkPolicy)}, not "deny-all"`);
    } catch (err) {
      // Not waited for, so a stop that hangs or fails doesn't hide why the sandbox was refused.
      void sandbox.stop().catch((stopErr: unknown) => console.error("[script-runner] a refused Vercel sandbox couldn't be stopped; it ends by itself later", { err: stopErr }));
      throw err;
    }
    return {
      write: (path, content, until) => session.writeFiles([{ path, content, mode: 0o644 }], { signal: until }),
      async run([cmd = "", ...args], { onOutput, signal: until, timeoutMs }) {
        const decoder = new TextDecoder();
        const stdout = new Writable({
          // Text stays text: made into bytes piece by piece, a character split over two pieces would be lost.
          decodeStrings: false,
          write(chunk: Uint8Array | string, _encoding, done) {
            onOutput(typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true }));
            done();
          },
        });
        return (await session.runCommand({ cmd, args, stdout, signal: until, timeoutMs })).exitCode;
      },
      end: () => session.stop(),
    };
  };
}
