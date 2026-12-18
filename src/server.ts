import "./lib/error-capture";

import { consumeLastCapturedError, logErrorWithoutRecording } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

type ServerEntryModule = { default?: ServerEntry } | ServerEntry;
type ServerEntryImporter = () => Promise<ServerEntryModule>;

const importServerEntry: ServerEntryImporter = () =>
  import("@tanstack/react-start/server-entry") as Promise<ServerEntryModule>;

export async function getServerEntry(
  importEntry: ServerEntryImporter = importServerEntry,
): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    const promise = importEntry()
      .then((m) => ((m as { default?: ServerEntry }).default ?? m) as ServerEntry)
      .catch((error) => {
        // فشل عابر في الاستيراد لا يُخزَّن طوال عمر الـisolate:
        // صفّر الوعد حتى يعيد الطلب التالي الاستيراد من جديد.
        if (serverEntryPromise === promise) serverEntryPromise = undefined;
        throw error;
      });
    serverEntryPromise = promise;
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  logErrorWithoutRecording(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// Hosting compresses every response at the edge. Never compress a body (gzip, brotli,
// CompressionStream) or set content-encoding here or in a server route: the body gets encoded
// twice and renders garbled.
export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
