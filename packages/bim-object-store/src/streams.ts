// SPDX-License-Identifier: Apache-2.0

/**
 * Every chunk of a stream, as one array.
 *
 * @param body - The stream to read to its end.
 * @returns The bytes. Rejects when the stream errors, with the stream's own error.
 */
export async function readAll(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.byteLength;
  }
  const [only] = chunks;
  if (chunks.length === 1 && only) return only;
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/**
 * A stream of one array.
 *
 * @param bytes - The bytes the stream yields.
 * @returns A stream that yields `bytes` once and ends.
 */
export function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}
