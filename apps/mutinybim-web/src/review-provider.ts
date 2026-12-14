import { parseModelReviews, ReviewAccessDenied, type ModelReviewProvider } from "./model-reviews";

const MAX_RESPONSE = 512 * 1024;

/** A deployment can connect its own review service without replacing the editor.
 * The URL and credential belong to the server, never to page data or an assistant. */
export function configuredReviews(origin: string, env: NodeJS.ProcessEnv = process.env): ModelReviewProvider | undefined {
  const endpoint = env.MUTINYBIM_WEB_REVIEWS_URL;
  const key = env.MUTINYBIM_WEB_REVIEWS_KEY;
  if (endpoint === undefined && key === undefined) return undefined;
  const invalid = () => new Error("[mutinybim-web] Check the review service URL and dedicated key");
  if (!endpoint || !key || !/^[\x21-\x7e]{32,512}$/.test(key)) throw invalid();
  let url: URL;
  try { url = new URL(endpoint); } catch { throw invalid(); }
  const loopback = (host: string) => ["127.0.0.1", "localhost", "[::1]"].includes(host);
  const local = loopback(new URL(origin).hostname) && loopback(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.origin === new URL(origin).origin ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))) throw invalid();

  return async ({ userId, sessionId, modelId, branch, revision }) => {
    const response = await fetch(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "content-type": "application/json", authorization: "Bearer " + key, "x-review-session-id": sessionId },
      body: JSON.stringify({ userId, modelId, branch, revision }),
    });
    if (response.status !== 200 || !response.body || response.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") {
      await response.body?.cancel();
      if (response.status === 403 || response.status === 404) throw new ReviewAccessDenied();
      throw new Error("Reviews unavailable");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > MAX_RESPONSE) throw new Error("Review response too large");
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    const body: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    if (!body || typeof body !== "object" || !("reviews" in body)) throw new Error("Invalid review response");
    return parseModelReviews(body.reviews);
  };
}
