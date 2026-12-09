import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { normalizeTimestamp, parseTelemetry, TelemetryStore } from "./domain.js";

const port = Number(process.env.PORT ?? 4173);
const maximumBodyBytes = 32_768;
const store = new TelemetryStore();

class PayloadTooLargeError extends Error {}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > maximumBodyBytes) throw new PayloadTooLargeError("request body exceeds 32 KiB");
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function validTimestamp(value: string): boolean {
  return normalizeTimestamp(value) !== null;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");

  if (request.method === "GET" && url.pathname === "/health") {
    send(response, 200, { status: "ok", service: "eco-energy-realtime-api" });
    return;
  }

  if (request.method === "POST" && url.pathname === "/v1/telemetry") {
    try {
      const parsed = parseTelemetry(await readJson(request));
      if (!parsed.ok) {
        send(response, 422, { errors: parsed.errors });
        return;
      }

      const result = store.ingest(parsed.reading);
      if (result === "sequence_conflict" || result === "out_of_order") {
        send(response, 409, { error: result, message: "Sequence must increase for each meter" });
        return;
      }
      if (result === "meter_capacity") {
        send(response, 503, { error: "meter capacity reached" });
        return;
      }
      send(response, 201, parsed.reading);
    } catch (error) {
      const status = error instanceof PayloadTooLargeError ? 413 : 400;
      send(response, status, { error: error instanceof Error ? error.message : "invalid request" });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/v1/telemetry") {
    const meterId = url.searchParams.get("meterId") ?? undefined;
    const since = url.searchParams.get("since") ?? undefined;
    const limitText = url.searchParams.get("limit");
    const limit = limitText === null ? 50 : Number(limitText);
    if (meterId !== undefined && (!meterId.trim() || meterId.length > 64)) {
      send(response, 400, { error: "meterId must contain 1 to 64 characters" });
      return;
    }
    if (since !== undefined && !validTimestamp(since)) {
      send(response, 400, { error: "since must be an ISO 8601 timestamp with a timezone" });
      return;
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      send(response, 400, { error: "limit must be an integer between 1 and 100" });
      return;
    }
    const readings = store.list({ meterId, since, limit });
    send(response, 200, { count: readings.length, readings });
    return;
  }

  const latestMatch = request.method === "GET" && url.pathname.match(/^\/v1\/meters\/([^/]+)\/latest$/);
  if (latestMatch) {
    try {
      const meterId = decodeURIComponent(latestMatch[1]).trim().toUpperCase();
      const reading = store.latest(meterId);
      if (!reading) {
        send(response, 404, { error: "meter has no telemetry" });
        return;
      }
      send(response, 200, reading);
    } catch {
      send(response, 400, { error: "invalid meter identifier" });
    }
    return;
  }

  send(response, 404, { error: "not found" });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`eco-energy-realtime-api listening on http://127.0.0.1:${port}`);
});
