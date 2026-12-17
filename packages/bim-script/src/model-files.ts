// SPDX-License-Identifier: Apache-2.0
// Host-side companion to defineScript. Never pass this client or its bearer
// into the isolated runner, script values, model, reports or audit log.
import { z } from "zod";

const file = z.object({
  id: z.uuid(), name: z.string().min(1).max(200), sizeBytes: z.number().int().positive().max(512 * 1024 ** 2),
  category: z.enum(["drawing", "ifc", "media", "asset"]),
});
export type ModelFile = z.infer<typeof file>;
const pageSchema = z.object({ files: file.array().max(100), more: z.boolean() });
const reservation = z.object({
  id: z.uuid(), url: z.url(), headers: z.object({
    "content-type": z.literal("application/octet-stream"), "if-none-match": z.literal("*"),
  }).strict(),
});
export class FileRequestError extends Error {
  constructor(readonly status: number, operation: string) {
    super(`Model file ${operation} failed (HTTP ${status}).`);
  }
}

function safeURL(value: string) {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== "https:" && !(loopback && url.protocol === "http:")))
    throw new Error("Model files require HTTPS or a loopback test host.");
  return url;
}

/** One model, one scoped grant. Only the original host receives Authorization. */
export function modelFiles(origin: string, model: string, token: string) {
  if (!/^[a-z0-9-]{1,100}$/.test(model) || !token || safeURL(origin).origin !== origin)
    throw new Error("Provide the model id, server origin and a file grant.");
  const base = origin + "/api/models/" + model + "/uploads";
  async function request(path: string, signal?: AbortSignal, body?: object) {
    const response = await fetch(base + path, {
      headers: { authorization: "Bearer " + token, ...(body && { "content-type": "application/json" }) },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
      redirect: "error", credentials: "omit", signal: signal ?? AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new FileRequestError(response.status, body ? "write" : "read");
    }
    return response;
  }
  async function metadata(id: string, signal?: AbortSignal) {
    const item = file.parse(await (await request("/" + z.uuid().parse(id) + "?metadata", signal)).json());
    if (item.id !== id) throw new Error("Wrong file returned.");
    return item;
  }
  return {
    metadata,
    async list(page = 0, signal?: AbortSignal) {
      z.number().int().min(0).max(999999).parse(page);
      return pageSchema.parse(await (await request("?page=" + page, signal)).json());
    },
    async download(id: string, signal?: AbortSignal) {
      return request("/" + z.uuid().parse(id) + "?download", signal);
    },
    async upload(name: string, data: Blob, signal?: AbortSignal) {
      const pending = await request("", signal, { name, size: data.size });
      const target = reservation.parse(await pending.json());
      const path = "/" + target.id;
      try {
        const bucket = safeURL(target.url);
        if (bucket.protocol !== "https:" && origin.startsWith("https:")) throw new Error("Insecure storage endpoint.");
        const put = await fetch(bucket, {
          method: "PUT", headers: target.headers, body: data, credentials: "omit",
          signal: signal ?? AbortSignal.timeout(900_000), redirect: "error",
        });
        await put.body?.cancel();
        if (!put.ok) throw new FileRequestError(put.status, "upload");
        const committed = await request(path + "/commit", signal, {});
        return z.object({ id: z.literal(target.id) }).parse(await committed.json());
      } catch (error) {
        await request(path + "/cancel", AbortSignal.timeout(5000), {}).then(r => r.body?.cancel()).catch(() => undefined);
        throw error;
      }
    },
  };
}
