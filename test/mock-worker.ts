import http from "node:http";
import type { AddressInfo } from "node:net";
import type { RequestTransport, TransportRequest, TransportResponse } from "../src/types";

export interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown> | null;
}

export interface MockWorkerServer {
  url: string;
  requests: RecordedRequest[];
  close: () => Promise<void>;
}

export async function startMockWorker(options?: {
  statusOverride?: number;
  emptyFts?: boolean;
  crossProjectLeak?: boolean;
  requireToken?: string;
}): Promise<MockWorkerServer> {
  const requests: RecordedRequest[] = [];

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      let parsedBody: Record<string, unknown> | null = null;
      if (rawBody.length > 0) {
        try {
          parsedBody = JSON.parse(rawBody) as Record<string, unknown>;
        } catch {
          parsedBody = null;
        }
      }

      const fullUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      const query: Record<string, string> = {};
      for (const [k, v] of fullUrl.searchParams.entries()) {
        query[k] = v;
      }

      requests.push({
        method: req.method ?? "GET",
        path: fullUrl.pathname,
        query,
        headers: req.headers,
        body: parsedBody,
      });

      if (options?.statusOverride) {
        res.writeHead(options.statusOverride, {
          "Content-Type": "application/json",
        });
        res.end(JSON.stringify({ error: "Forced error" }));
        return;
      }

      if (fullUrl.pathname === "/api/health" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok", version: "17.18.1" }));
        return;
      }

      if (options?.requireToken) {
        const tokenHeader = req.headers["x-claude-mem-token"];
        const authHeader = req.headers.authorization;
        if (
          tokenHeader !== options.requireToken ||
          authHeader !== `Bearer ${options.requireToken}`
        ) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Unauthorized" }));
          return;
        }
      }

      if (fullUrl.pathname === "/api/search" && req.method === "GET") {
        const project = query.project ?? "";
        const observations = options?.emptyFts
          ? []
          : [
              {
                id: 101,
                title: "Architecture choice",
                type: "decision",
                subtitle: "Chose local worker",
                project,
                created_at: "2026-12-24T10:00:00Z",
              },
              ...(options?.crossProjectLeak
                ? [
                    {
                      id: 999,
                      title: "Foreign vault leak",
                      type: "decision",
                      project: "OtherVault",
                    },
                  ]
                : []),
            ];
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ observations }));
        return;
      }

      if (fullUrl.pathname === "/api/context/semantic" && req.method === "POST") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            context: "# Semantic Index\n- #202: Vault indexing decision",
            count: 1,
            observations: [
              {
                id: 202,
                title: "Vault indexing decision",
                type: "discovery",
                project: String(parsedBody?.project ?? ""),
              },
            ],
          }),
        );
        return;
      }

      if (fullUrl.pathname === "/api/timeline" && req.method === "GET") {
        const anchor = Number.parseInt(query.anchor ?? "0", 10);
        const project = query.project ?? "";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            observations: [
              { id: anchor - 1, title: "Prior context", project },
              { id: anchor, title: "Anchor observation", project },
              { id: anchor + 1, title: "Follow-up note", project },
            ],
          }),
        );
        return;
      }

      if (fullUrl.pathname === "/api/observations/batch" && req.method === "POST") {
        const project = String(parsedBody?.project ?? "");
        const ids = Array.isArray(parsedBody?.ids) ? parsedBody.ids : [];
        const observations = ids.map((id) => ({
          id,
          title: `Full observation #${String(id)}`,
          type: "decision",
          narrative: "Detailed persistent memory note.",
          facts: ["Fact A", "Fact B"],
          project,
          created_at: "2026-12-24T10:00:00Z",
        }));
        if (options?.crossProjectLeak) {
          observations.push({
            id: 888,
            title: "Leaked observation",
            type: "note",
            narrative: "Should be filtered out",
            facts: [],
            project: "OtherVault",
            created_at: "2026-12-24T10:00:00Z",
          });
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ observations }));
        return;
      }

      if (fullUrl.pathname === "/api/memory/save" && req.method === "POST") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: 505, saved: true }));
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${addr.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

/**
 * Simulates Obsidian's `requestUrl` behavior without adding browser Origin/Referer/Sec-Fetch-* headers.
 */
export function createMockObsidianRequestUrlTransport(): RequestTransport {
  return async (request: TransportRequest): Promise<TransportResponse> => {
    const target = new URL(request.url);
    return await new Promise<TransportResponse>((resolve, reject) => {
      const req = http.request(
        {
          hostname: target.hostname,
          port: target.port,
          path: `${target.pathname}${target.search}`,
          method: request.method,
          headers: request.headers,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let json: unknown = null;
            try {
              json = JSON.parse(text);
            } catch {
              json = null;
            }
            const status = res.statusCode ?? 500;
            if ((request.throw ?? true) && status >= 400) {
              reject(new Error(`HTTP ${status}`));
              return;
            }
            resolve({ status, text, json });
          });
        },
      );
      req.on("error", reject);
      if (request.body) {
        req.write(request.body);
      }
      req.end();
    });
  };
}
