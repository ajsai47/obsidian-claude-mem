import {
  buildLoopbackHeaders,
  normalizeWorkerUrl,
  resolveProjectScope,
  sanitizeMemoryText,
} from "./sanitize";
import type {
  BatchOutcome,
  ClaudeMemSettings,
  HealthStatus,
  ObservationRecord,
  RequestTransport,
  SaveMemoryInput,
  SaveOutcome,
  SearchObservation,
  SearchOutcome,
  TimelineEntry,
  TimelineOutcome,
} from "./types";

const SEMANTIC_CONTEXT_MIN_QUERY_CHARS = 3;

export class ClaudeMemClient {
  constructor(
    private readonly transport: RequestTransport,
    private readonly getSettings: () => ClaudeMemSettings,
    private readonly getVaultName: () => string,
  ) {}

  getProjectScope(): string {
    const settings = this.getSettings();
    return resolveProjectScope(settings.projectOverride, this.getVaultName());
  }

  private getBaseUrl(): string {
    return normalizeWorkerUrl(this.getSettings().workerUrl);
  }

  async checkHealth(): Promise<HealthStatus> {
    const url = `${this.getBaseUrl()}/api/health`;
    try {
      const response = await this.transport({
        url,
        method: "GET",
        headers: buildLoopbackHeaders("", false),
        throw: false,
      });
      if (response.status >= 200 && response.status < 300) {
        const body = asRecord(response.json);
        return {
          ok: true,
          offline: false,
          statusCode: response.status,
          version: typeof body?.version === "string" ? body.version : undefined,
        };
      }
      return {
        ok: false,
        offline: false,
        statusCode: response.status,
        error: `Worker returned HTTP ${response.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        offline: true,
        error: formatError(err),
      };
    }
  }

  async searchIndex(query: string, limit?: number): Promise<SearchOutcome> {
    const project = this.getProjectScope();
    if (!project) {
      return {
        ok: false,
        offline: false,
        source: "none",
        observations: [],
        error: "Project scope is empty. Open a vault or configure Project scope.",
      };
    }

    const settings = this.getSettings();
    const trimmed = query.trim();
    const effectiveLimit = clampPositiveInt(
      limit ?? settings.searchLimit,
      1,
      50,
    );

    const params = new URLSearchParams({
      format: "json",
      project,
      type: "observations",
      limit: String(effectiveLimit),
    });
    if (trimmed.length > 0) {
      params.set("query", trimmed);
    }

    const searchUrl = `${this.getBaseUrl()}/api/search?${params.toString()}`;
    try {
      const response = await this.transport({
        url: searchUrl,
        method: "GET",
        headers: buildLoopbackHeaders(settings.localApiToken, false),
        throw: false,
      });

      if (response.status < 200 || response.status >= 300) {
        return {
          ok: false,
          offline: false,
          source: "none",
          observations: [],
          error: `Search failed with HTTP ${response.status}`,
        };
      }

      const rawList = extractSearchObservations(response.json).filter(
        (item) => !item.project || item.project === project,
      );

      if (rawList.length > 0) {
        return {
          ok: true,
          offline: false,
          source: "fts",
          observations: rawList,
        };
      }

      if (trimmed.length >= SEMANTIC_CONTEXT_MIN_QUERY_CHARS) {
        return await this.searchSemanticFallback(trimmed, project, effectiveLimit);
      }

      return {
        ok: true,
        offline: false,
        source: "fts",
        observations: [],
      };
    } catch (err) {
      return {
        ok: false,
        offline: true,
        source: "none",
        observations: [],
        error: formatError(err),
      };
    }
  }

  private async searchSemanticFallback(
    query: string,
    project: string,
    limit: number,
  ): Promise<SearchOutcome> {
    const settings = this.getSettings();
    const semanticUrl = `${this.getBaseUrl()}/api/context/semantic`;
    try {
      const response = await this.transport({
        url: semanticUrl,
        method: "POST",
        contentType: "application/json",
        headers: buildLoopbackHeaders(settings.localApiToken, true),
        body: JSON.stringify({
          q: query,
          project,
          limit,
          format: "index",
        }),
        throw: false,
      });

      if (response.status < 200 || response.status >= 300) {
        return {
          ok: false,
          offline: false,
          source: "none",
          observations: [],
          error: `Semantic context failed with HTTP ${response.status}`,
        };
      }

      const payload = asRecord(response.json);
      const context =
        typeof payload?.context === "string" ? payload.context : undefined;
      const observations = extractSearchObservations(payload).filter(
        (item) => !item.project || item.project === project,
      );

      return {
        ok: true,
        offline: false,
        source: "semantic",
        observations,
        semanticContext: context,
      };
    } catch (err) {
      return {
        ok: false,
        offline: true,
        source: "none",
        observations: [],
        error: formatError(err),
      };
    }
  }

  async getTimeline(
    anchorId: number,
    depthBefore?: number,
    depthAfter?: number,
  ): Promise<TimelineOutcome> {
    const project = this.getProjectScope();
    if (!project) {
      return {
        ok: false,
        offline: false,
        entries: [],
        error: "Project scope is empty.",
      };
    }
    if (!Number.isInteger(anchorId) || anchorId <= 0) {
      return {
        ok: false,
        offline: false,
        entries: [],
        error: "Timeline anchor must be a positive integer ID.",
      };
    }

    const settings = this.getSettings();
    const before = clampPositiveInt(
      depthBefore ?? settings.timelineDepthBefore,
      0,
      25,
    );
    const after = clampPositiveInt(
      depthAfter ?? settings.timelineDepthAfter,
      0,
      25,
    );

    // `anchor` is strictly mutually exclusive with `query` on /api/timeline.
    const params = new URLSearchParams({
      anchor: String(anchorId),
      depth_before: String(before),
      depth_after: String(after),
      project,
    });
    const url = `${this.getBaseUrl()}/api/timeline?${params.toString()}`;

    try {
      const response = await this.transport({
        url,
        method: "GET",
        headers: buildLoopbackHeaders(settings.localApiToken, false),
        throw: false,
      });
      if (response.status < 200 || response.status >= 300) {
        return {
          ok: false,
          offline: false,
          entries: [],
          error: `Timeline failed with HTTP ${response.status}`,
        };
      }

      const entries = extractTimelineEntries(response.json, anchorId).filter(
        (item) => !item.project || item.project === project,
      );
      return {
        ok: true,
        offline: false,
        entries,
      };
    } catch (err) {
      return {
        ok: false,
        offline: true,
        entries: [],
        error: formatError(err),
      };
    }
  }

  async getObservationsBatch(ids: number[]): Promise<BatchOutcome> {
    const project = this.getProjectScope();
    if (!project) {
      return {
        ok: false,
        offline: false,
        observations: [],
        error: "Project scope is empty.",
      };
    }

    const cleanIds = ids.filter((id) => Number.isInteger(id) && id > 0);
    if (cleanIds.length === 0) {
      return {
        ok: true,
        offline: false,
        observations: [],
      };
    }

    const settings = this.getSettings();
    const url = `${this.getBaseUrl()}/api/observations/batch`;

    try {
      const response = await this.transport({
        url,
        method: "POST",
        contentType: "application/json",
        headers: buildLoopbackHeaders(settings.localApiToken, true),
        body: JSON.stringify({
          ids: cleanIds,
          project,
          countAccess: false,
          limit: cleanIds.length,
        }),
        throw: false,
      });

      if (response.status < 200 || response.status >= 300) {
        return {
          ok: false,
          offline: false,
          observations: [],
          error: `Batch fetch failed with HTTP ${response.status}`,
        };
      }

      const records = extractBatchRecords(response.json).filter(
        (item) => !item.project || item.project === project,
      );
      return {
        ok: true,
        offline: false,
        observations: records,
      };
    } catch (err) {
      return {
        ok: false,
        offline: true,
        observations: [],
        error: formatError(err),
      };
    }
  }

  async saveMemory(input: SaveMemoryInput): Promise<SaveOutcome> {
    const project = this.getProjectScope();
    if (!project) {
      return {
        ok: false,
        offline: false,
        error: "Project scope is empty. Open a vault or configure Project scope.",
      };
    }

    const cleanedText = sanitizeMemoryText(input.text);
    if (cleanedText.length === 0) {
      return {
        ok: false,
        offline: false,
        error: "Cannot save empty or entirely private selection.",
      };
    }

    const payload: Record<string, unknown> = {
      text: cleanedText,
      project,
    };

    const cleanedTitle = input.title ? sanitizeMemoryText(input.title) : "";
    if (cleanedTitle.length > 0) {
      payload.title = cleanedTitle;
    }

    const metadata: Record<string, unknown> = {
      source: "obsidian-claude-mem",
    };
    if (input.notePath && input.notePath.trim().length > 0) {
      metadata.note_path = input.notePath.trim();
    }
    if (input.tags && input.tags.length > 0) {
      metadata.tags = input.tags;
    }
    payload.metadata = metadata;

    const settings = this.getSettings();
    const url = `${this.getBaseUrl()}/api/memory/save`;

    try {
      const response = await this.transport({
        url,
        method: "POST",
        contentType: "application/json",
        headers: buildLoopbackHeaders(settings.localApiToken, true),
        body: JSON.stringify(payload),
        throw: false,
      });

      if (response.status < 200 || response.status >= 300) {
        return {
          ok: false,
          offline: false,
          error: `Save failed with HTTP ${response.status}`,
        };
      }

      const body = asRecord(response.json);
      const id =
        typeof body?.id === "number" || typeof body?.id === "string"
          ? body.id
          : undefined;
      return {
        ok: true,
        offline: false,
        id,
      };
    } catch (err) {
      return {
        ok: false,
        offline: true,
        error: formatError(err),
      };
    }
  }
}

export function formatObservationMarkdown(obs: ObservationRecord): string {
  const title = obs.title?.trim() || `Observation #${obs.id}`;
  const metaParts: string[] = [`#${obs.id}`];
  if (obs.type) metaParts.push(obs.type);
  if (obs.created_at) metaParts.push(obs.created_at);

  const lines: string[] = [`> [!note] Claude-Mem: ${title} (${metaParts.join(" · ")})`];
  const body = obs.narrative?.trim() || obs.text?.trim() || obs.subtitle?.trim();
  if (body) {
    for (const line of body.split(/\r?\n/)) {
      lines.push(`> ${line}`);
    }
  }
  if (obs.facts && obs.facts.length > 0) {
    lines.push(">");
    lines.push("> **Facts:**");
    for (const fact of obs.facts) {
      lines.push(`> - ${fact}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function extractSearchObservations(payload: unknown): SearchObservation[] {
  const rec = asRecord(payload);
  const rawList = Array.isArray(rec?.observations)
    ? rec.observations
    : Array.isArray(rec?.results)
      ? rec.results
      : Array.isArray(payload)
        ? payload
        : [];
  const out: SearchObservation[] = [];
  for (const item of rawList) {
    const obj = asRecord(item);
    if (!obj || typeof obj.id !== "number") continue;
    out.push({
      id: obj.id,
      title:
        typeof obj.title === "string" && obj.title.trim().length > 0
          ? obj.title
          : `Observation #${obj.id}`,
      type: typeof obj.type === "string" ? obj.type : undefined,
      subtitle: typeof obj.subtitle === "string" ? obj.subtitle : undefined,
      project: typeof obj.project === "string" ? obj.project : undefined,
      created_at:
        typeof obj.created_at === "string" ? obj.created_at : undefined,
      created_at_epoch:
        typeof obj.created_at_epoch === "number"
          ? obj.created_at_epoch
          : undefined,
    });
  }
  return out;
}

function extractTimelineEntries(
  payload: unknown,
  anchorId: number,
): TimelineEntry[] {
  const rec = asRecord(payload);
  const rawList = Array.isArray(rec?.observations)
    ? rec.observations
    : Array.isArray(rec?.timeline)
      ? rec.timeline
      : Array.isArray(rec?.items)
        ? rec.items
        : Array.isArray(payload)
          ? payload
          : [];
  const out: TimelineEntry[] = [];
  for (const item of rawList) {
    const obj = asRecord(item);
    if (!obj || typeof obj.id !== "number") continue;
    out.push({
      id: obj.id,
      title: typeof obj.title === "string" ? obj.title : `Observation #${obj.id}`,
      type: typeof obj.type === "string" ? obj.type : undefined,
      project: typeof obj.project === "string" ? obj.project : undefined,
      created_at:
        typeof obj.created_at === "string" ? obj.created_at : undefined,
      isAnchor: obj.id === anchorId,
    });
  }
  return out;
}

function extractBatchRecords(payload: unknown): ObservationRecord[] {
  const rec = asRecord(payload);
  const rawList = Array.isArray(rec?.observations)
    ? rec.observations
    : Array.isArray(payload)
      ? payload
      : [];
  const out: ObservationRecord[] = [];
  for (const item of rawList) {
    const obj = asRecord(item);
    if (!obj || typeof obj.id !== "number") continue;
    out.push({
      id: obj.id,
      title: typeof obj.title === "string" ? obj.title : undefined,
      subtitle: typeof obj.subtitle === "string" ? obj.subtitle : undefined,
      type: typeof obj.type === "string" ? obj.type : undefined,
      text: typeof obj.text === "string" ? obj.text : undefined,
      narrative: typeof obj.narrative === "string" ? obj.narrative : undefined,
      facts: Array.isArray(obj.facts)
        ? obj.facts.filter((f): f is string => typeof f === "string")
        : undefined,
      concepts: Array.isArray(obj.concepts)
        ? obj.concepts.filter((c): c is string => typeof c === "string")
        : undefined,
      files_read: Array.isArray(obj.files_read)
        ? obj.files_read.filter((f): f is string => typeof f === "string")
        : undefined,
      files_modified: Array.isArray(obj.files_modified)
        ? obj.files_modified.filter((f): f is string => typeof f === "string")
        : undefined,
      project: typeof obj.project === "string" ? obj.project : undefined,
      created_at:
        typeof obj.created_at === "string" ? obj.created_at : undefined,
    });
  }
  return out;
}

function clampPositiveInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
