import { describe, expect, test } from "bun:test";
import { ClaudeMemClient, formatObservationMarkdown } from "../src/client";
import { stripBrowserHeaders } from "../src/sanitize";
import { DEFAULT_SETTINGS, type ClaudeMemSettings } from "../src/types";
import {
  createMockObsidianRequestUrlTransport,
  startMockWorker,
} from "./mock-worker";

function makeClient(
  workerUrl: string,
  overrides?: Partial<ClaudeMemSettings>,
  vaultName = "ResearchVault",
): ClaudeMemClient {
  const settings: ClaudeMemSettings = {
    ...DEFAULT_SETTINGS,
    workerUrl,
    ...overrides,
  };
  return new ClaudeMemClient(
    createMockObsidianRequestUrlTransport(),
    () => settings,
    () => vaultName,
  );
}

describe("ClaudeMemClient (Obsidian requestUrl contract)", () => {
  test("checkHealth probes GET /api/health without auth or browser headers", async () => {
    const worker = await startMockWorker({ requireToken: "secret-token-123" });
    try {
      const client = makeClient(worker.url, { localApiToken: "secret-token-123" });
      const health = await client.checkHealth();
      expect(health.ok).toBe(true);
      expect(health.offline).toBe(false);
      expect(health.version).toBe("17.18.1");
      expect(worker.requests[0].path).toBe("/api/health");
      expect(worker.requests[0].headers.origin).toBeUndefined();
      expect(worker.requests[0].headers.referer).toBeUndefined();
      expect(worker.requests[0].headers["sec-fetch-site"]).toBeUndefined();
    } finally {
      await worker.close();
    }
  });

  test("3-step progressive disclosure enforces project isolation, anchor/query exclusivity, countAccess=false, and dual token headers", async () => {
    const worker = await startMockWorker({
      requireToken: "tok-obsidian-999",
      crossProjectLeak: true,
    });
    try {
      const client = makeClient(worker.url, { localApiToken: "tok-obsidian-999" });

      // Step 1: Search index
      const search = await client.searchIndex("architecture");
      expect(search.ok).toBe(true);
      expect(search.source).toBe("fts");
      expect(search.observations.length).toBe(1);
      expect(search.observations[0].id).toBe(101);

      const searchReq = worker.requests[0];
      expect(searchReq.path).toBe("/api/search");
      expect(searchReq.query.format).toBe("json");
      expect(searchReq.query.project).toBe("ResearchVault");
      expect(searchReq.query.type).toBe("observations");
      expect(searchReq.headers["x-claude-mem-token"]).toBe("tok-obsidian-999");
      expect(searchReq.headers.authorization).toBe("Bearer tok-obsidian-999");

      // Step 2: Timeline (anchor mutually exclusive with query)
      const timeline = await client.getTimeline(101, 2, 2);
      expect(timeline.ok).toBe(true);
      expect(timeline.entries.length).toBe(3);
      expect(timeline.entries[1].isAnchor).toBe(true);

      const timelineReq = worker.requests[1];
      expect(timelineReq.path).toBe("/api/timeline");
      expect(timelineReq.query.anchor).toBe("101");
      expect(timelineReq.query.query).toBeUndefined();
      expect(timelineReq.query.project).toBe("ResearchVault");

      // Step 3: Batch observations with countAccess=false + defensive project filter
      const batch = await client.getObservationsBatch([101]);
      expect(batch.ok).toBe(true);
      expect(batch.observations.length).toBe(1);
      expect(batch.observations[0].id).toBe(101);

      const batchReq = worker.requests[2];
      expect(batchReq.path).toBe("/api/observations/batch");
      expect(batchReq.body?.countAccess).toBe(false);
      expect(batchReq.body?.project).toBe("ResearchVault");

      const md = formatObservationMarkdown(batch.observations[0]);
      expect(md).toContain("> [!note] Claude-Mem: Full observation #101");
      expect(md).toContain("Fact A");
    } finally {
      await worker.close();
    }
  });

  test("semantic fallback only invokes POST /api/context/semantic when query length >= 3", async () => {
    const worker = await startMockWorker({ emptyFts: true });
    try {
      const client = makeClient(worker.url);

      const shortRes = await client.searchIndex("ab");
      expect(shortRes.ok).toBe(true);
      expect(shortRes.observations.length).toBe(0);
      expect(worker.requests.length).toBe(1);

      const longRes = await client.searchIndex("indexing");
      expect(longRes.ok).toBe(true);
      expect(longRes.source).toBe("semantic");
      expect(longRes.observations.length).toBe(1);
      expect(longRes.observations[0].id).toBe(202);
      expect(worker.requests.length).toBe(3);

      const semanticReq = worker.requests[2];
      expect(semanticReq.path).toBe("/api/context/semantic");
      expect(semanticReq.body?.format).toBe("index");
      expect(semanticReq.body?.q).toBe("indexing");
      expect(semanticReq.body?.project).toBe("ResearchVault");
    } finally {
      await worker.close();
    }
  });

  test("saveMemory strips <private> blocks and secrets, sends strict schema, and never emits browser headers", async () => {
    const worker = await startMockWorker({ requireToken: "tok-save" });
    try {
      const client = makeClient(worker.url, { localApiToken: "tok-save" });
      const res = await client.saveMemory({
        text: "Use SQLite WAL mode. <private>secret note</private> key=sk-abcdefghijklmnopqrstuvwxyz1234",
        title: "Storage Note",
        notePath: "Architecture/Storage.md",
      });
      expect(res.ok).toBe(true);
      expect(res.id).toBe(505);

      const saveReq = worker.requests[0];
      expect(saveReq.path).toBe("/api/memory/save");
      expect(saveReq.body?.project).toBe("ResearchVault");
      expect(saveReq.body?.title).toBe("Storage Note");
      expect(String(saveReq.body?.text)).not.toContain("secret note");
      expect(String(saveReq.body?.text)).not.toContain("sk-abcdefghijklmnopqrstuvwxyz1234");
      expect(String(saveReq.body?.text)).toContain("[REDACTED_API_KEY]");
      expect(Object.keys(saveReq.body ?? {}).sort()).toEqual([
        "metadata",
        "project",
        "text",
        "title",
      ]);
      expect(saveReq.headers.origin).toBeUndefined();
      expect(saveReq.headers.referer).toBeUndefined();
    } finally {
      await worker.close();
    }
  });

  test("fails closed when project scope is empty and degrades gracefully offline", async () => {
    const client = makeClient("http://127.0.0.1:1", {}, "");
    const emptyScopeSearch = await client.searchIndex("anything");
    expect(emptyScopeSearch.ok).toBe(false);
    expect(emptyScopeSearch.error).toContain("Project scope is empty");

    const scopedClient = makeClient("http://127.0.0.1:1");
    const offlineHealth = await scopedClient.checkHealth();
    expect(offlineHealth.ok).toBe(false);
    expect(offlineHealth.offline).toBe(true);

    const offlineSave = await scopedClient.saveMemory({ text: "hello world" });
    expect(offlineSave.ok).toBe(false);
    expect(offlineSave.offline).toBe(true);
  });

  test("stripBrowserHeaders removes Origin, Referer, and Sec-Fetch-* headers", () => {
    const cleaned = stripBrowserHeaders({
      Accept: "application/json",
      Origin: "app://obsidian.md",
      Referer: "app://obsidian.md/",
      "Sec-Fetch-Site": "cross-site",
      "X-Claude-Mem-Token": "abc",
    });
    expect(cleaned).toEqual({
      Accept: "application/json",
      "X-Claude-Mem-Token": "abc",
    });
  });
});
