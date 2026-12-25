import { readdirSync, readFileSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchWithin, NoAnswerError } from "./outbound";

/** Against a real local server: what `fetch` does when a reply stalls is the thing under test. */
describe("fetchWithin", () => {
  let server: Server | undefined;
  const serve = async (listener: RequestListener) => {
    server = createServer(listener);
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/things?email=a@example.com`;
  };

  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logged = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    logged.mockRestore();
    server?.closeAllConnections();
    server?.close();
    server = undefined;
  });

  it("passes an answer through, whatever its status", async () => {
    const url = await serve((_req, res) => res.writeHead(402, { "x-id": "1" }).end('{"error":{"message":"No"}}'));
    const res = await fetchWithin("Stripe", url);
    expect([res.status, res.ok, res.headers.get("x-id")]).toEqual([402, false, "1"]);
    expect(await res.json()).toEqual({ error: { message: "No" } });
  });

  it("passes an answer with no body through", async () => {
    const url = await serve((_req, res) => res.writeHead(204).end());
    expect((await fetchWithin("Stripe", url)).status).toBe(204);
  });

  it("gives up on a service that never answers", async () => {
    const url = await serve(() => {});
    await expect(fetchWithin("Stripe", url, {}, 100)).rejects.toThrow("Stripe did not answer.");
  });

  /** Callers read bodies with `.catch(() => ({}))`, so this must fail here or it reads as an empty success. */
  it("gives up on an answer that stops half way, rather than calling it a success", async () => {
    const url = await serve((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.write('{"id":"re_');
    });
    await expect(fetchWithin("Stripe", url, {}, 100)).rejects.toBeInstanceOf(NoAnswerError);
  });

  it("logs which call it was, without the query, which can name a customer", async () => {
    const url = await serve(() => {});
    await fetchWithin("Stripe", url, {}, 50).catch(() => {});
    expect(logged.mock.calls[0][0]).toBe("[outbound] Stripe GET /v1/things");
  });
});

/** Every call with no limit was written by someone who did not think of it. This thinks of it for them. */
it("no server code calls another service without a time limit", () => {
  const files = ["lib", "app"].flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .map((f) => join(dir, f).replaceAll("\\", "/"))
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      // The browser's half: these call Markii's own API.
      .filter((f) => !f.startsWith("lib/api/")),
  );
  const unlimited = files.flatMap((file) => {
    const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    return [...code.matchAll(/(?<![\w.])fetch\(/g)]
      .filter((m) => !/signal\s*:/.test(code.slice(m.index, m.index + 600)))
      .map(() => file);
  });
  expect(unlimited).toEqual([]);
  expect(files.length).toBeGreaterThan(200);
});
