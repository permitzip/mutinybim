// SPDX-License-Identifier: Apache-2.0

import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

/**
 * Outbound HTTP transport for the hosted app's remote thermal simulation worker.
 *
 * Enforces TLS 1.3 minimum (`minVersion: "TLSv1.3"`) on `https://` endpoints
 * per `docs/CRYPTOGRAPHY.md` (NSA PP-26-4956 / CNSA 2.0 Step 2), and refuses
 * to send Bearer credentials over cleartext `http://` to non-loopback hosts.
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

function flattenHeaders(headers?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (Array.isArray(headers)) {
    for (const [k, v] of headers) out[k.toLowerCase()] = v;
    return out;
  }
  if (typeof (headers as Headers).forEach === "function") {
    (headers as Headers).forEach((v, k) => {
      out[k.toLowerCase()] = v;
    });
    return out;
  }
  for (const [k, v] of Object.entries(headers as Record<string, string>)) {
    out[k.toLowerCase()] = v;
  }
  return out;
}

export interface ThermalWorkerFetchOptions {
  /** Override minimum TLS version for tests; defaults strictly to `"TLSv1.3"`. */
  readonly minTlsVersion?: "TLSv1.3";
}

export function createThermalWorkerFetch(opts?: ThermalWorkerFetchOptions): typeof fetch {
  const minVersion = opts?.minTlsVersion ?? "TLSv1.3";

  return async function thermalWorkerFetch(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const target = new URL(rawUrl);
    const isHttps = target.protocol === "https:";
    const isHttp = target.protocol === "http:";
    if (!isHttps && !isHttp) {
      throw new Error(`Thermal worker URL must use https:// (got ${target.protocol}).`);
    }

    const headers = flattenHeaders(init?.headers);
    if (isHttp && !isLoopbackHostname(target.hostname) && headers.authorization) {
      throw new Error(
        `Refusing to send thermal worker credentials over cleartext http:// to non-loopback host "${target.hostname}". Use https:// (TLS 1.3).`,
      );
    }

    const method = (init?.method ?? "GET").toUpperCase();
    const bodyBuf =
      typeof init?.body === "string"
        ? Buffer.from(init.body, "utf8")
        : init?.body instanceof Uint8Array
          ? Buffer.from(init.body)
          : undefined;
    if (bodyBuf && !headers["content-length"]) {
      headers["content-length"] = String(bodyBuf.byteLength);
    }

    return new Promise<Response>((resolve, reject) => {
      const reqOpts = {
        hostname: target.hostname,
        port: target.port || undefined,
        path: `${target.pathname}${target.search}`,
        method,
        headers,
        signal: init?.signal ?? undefined,
      };

      const req = isHttps
        ? httpsRequest({ ...reqOpts, minVersion }, handleResponse)
        : httpRequest(reqOpts, handleResponse);

      function handleResponse(res: import("node:http").IncomingMessage): void {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          const status = res.statusCode ?? 502;
          const respHeaders = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) {
              for (const item of v) respHeaders.append(k, item);
            } else if (typeof v === "string") {
              respHeaders.set(k, v);
            }
          }
          resolve(new Response(buf, { status, headers: respHeaders }));
        });
        res.on("error", reject);
      }

      req.on("error", reject);
      if (bodyBuf) req.write(bodyBuf);
      req.end();
    });
  };
}
