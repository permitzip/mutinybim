// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";

const call = z.looseObject({ id: z.union([z.string(), z.number()]), method: z.string() });

/** The JSON-RPC id of the call a request carries, if it carries one. */
function callId(init: RequestInit | undefined): string | number | undefined {
  if (init?.method !== "POST" || typeof init.body !== "string") return undefined;
  return call.safeParse(JSON.parse(init.body)).data?.id;
}

/**
 * `fetch` for the tool client. The server answers a call with an event stream.
 * If that stream drops, the client doesn't fail the call: it waits out the
 * call's whole timeout, then blames a slow server. So this ends every such
 * stream with "connection closed" (-32000) for its call. After a real answer
 * the client no longer knows that id and ignores it.
 *
 * Nothing is sent again: a change may have been saved before the drop. The
 * server gives its events no ids, so a dropped stream could not be resumed.
 */
export async function fetchAnswer(url: string | URL, init?: RequestInit): Promise<Response> {
  const id = callId(init);
  const response = await fetch(url, init);
  if (id === undefined || !response.ok || !response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) return response;
  const closed = JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: "Connection closed" } });
  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await reader.read().catch(() => null);
      if (next?.value) return controller.enqueue(next.value);
      // The blank line first ends an event that was cut off partway.
      controller.enqueue(new TextEncoder().encode(`\n\nevent: message\ndata: ${closed}\n\n`));
      controller.close();
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}
