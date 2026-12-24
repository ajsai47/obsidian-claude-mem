export interface ClaudeMemSettings {
  workerUrl: string;
  localApiToken: string;
  projectOverride: string;
  searchLimit: number;
  timelineDepthBefore: number;
  timelineDepthAfter: number;
}

export const DEFAULT_SETTINGS: ClaudeMemSettings = {
  workerUrl: "http://127.0.0.1:37777",
  localApiToken: "",
  projectOverride: "",
  searchLimit: 10,
  timelineDepthBefore: 3,
  timelineDepthAfter: 3,
};

export interface TransportRequest {
  url: string;
  method: "GET" | "POST";
  contentType?: string;
  body?: string;
  headers?: Record<string, string>;
  throw?: boolean;
}

export interface TransportResponse {
  status: number;
  text: string;
  json: unknown;
}

export type RequestTransport = (
  request: TransportRequest,
) => Promise<TransportResponse>;

export interface HealthStatus {
  ok: boolean;
  offline: boolean;
  statusCode?: number;
  version?: string;
  error?: string;
}

export interface SearchObservation {
  id: number;
  title: string;
  type?: string;
  subtitle?: string;
  project?: string;
  created_at?: string;
  created_at_epoch?: number;
}

export interface SearchOutcome {
  ok: boolean;
  offline: boolean;
  source: "fts" | "semantic" | "none";
  observations: SearchObservation[];
  semanticContext?: string;
  error?: string;
}

export interface TimelineEntry {
  id: number;
  title?: string;
  type?: string;
  project?: string;
  created_at?: string;
  isAnchor?: boolean;
}

export interface TimelineOutcome {
  ok: boolean;
  offline: boolean;
  entries: TimelineEntry[];
  error?: string;
}

export interface ObservationRecord {
  id: number;
  title?: string;
  subtitle?: string;
  type?: string;
  text?: string;
  narrative?: string;
  facts?: string[];
  concepts?: string[];
  files_read?: string[];
  files_modified?: string[];
  project?: string;
  created_at?: string;
}

export interface BatchOutcome {
  ok: boolean;
  offline: boolean;
  observations: ObservationRecord[];
  error?: string;
}

export interface SaveMemoryInput {
  text: string;
  title?: string;
  notePath?: string;
  tags?: string[];
}

export interface SaveOutcome {
  ok: boolean;
  offline: boolean;
  id?: number | string;
  error?: string;
}
