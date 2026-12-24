import {
  Editor,
  MarkdownFileInfo,
  MarkdownView,
  Notice,
  Plugin,
  requestUrl,
} from "obsidian";
import { ClaudeMemClient } from "./client";
import { ClaudeMemSearchModal } from "./modal";
import { ClaudeMemSettingTab } from "./settings";
import {
  ClaudeMemSettings,
  DEFAULT_SETTINGS,
  RequestTransport,
  TransportRequest,
  TransportResponse,
} from "./types";

const HEALTH_POLL_INTERVAL_MS = 30_000;

export function createObsidianTransport(): RequestTransport {
  return async (request: TransportRequest): Promise<TransportResponse> => {
    const response = await requestUrl({
      url: request.url,
      method: request.method,
      contentType: request.contentType,
      body: request.body,
      headers: request.headers,
      throw: request.throw ?? false,
    });
    let parsedJson: unknown = null;
    try {
      parsedJson = response.json;
    } catch {
      parsedJson = null;
    }
    return {
      status: response.status,
      text: response.text,
      json: parsedJson,
    };
  };
}

export default class ClaudeMemPlugin extends Plugin {
  settings: ClaudeMemSettings = { ...DEFAULT_SETTINGS };
  client!: ClaudeMemClient;
  private statusBarEl: HTMLElement | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.client = new ClaudeMemClient(
      createObsidianTransport(),
      () => this.settings,
      () => this.app.vault.getName(),
    );

    this.statusBarEl = this.addStatusBarItem();
    this.statusBarEl.addClass("claude-mem-status-bar");
    this.statusBarEl.setText("Claude-Mem: checking...");
    this.statusBarEl.addEventListener("click", () => {
      void this.showHealthNotice();
    });

    this.addCommand({
      id: "search-insert-memory",
      name: "Search and insert memory",
      callback: () => {
        new ClaudeMemSearchModal(this.app, this.client).open();
      },
    });

    this.addCommand({
      id: "save-selection-memory",
      name: "Save selection to memory",
      editorCallback: (editor: Editor, ctx: MarkdownView | MarkdownFileInfo) => {
        void this.saveEditorSelection(editor, ctx);
      },
    });

    this.addCommand({
      id: "check-worker-health",
      name: "Check worker health",
      callback: () => {
        void this.showHealthNotice();
      },
    });

    this.addSettingTab(new ClaudeMemSettingTab(this.app, this));

    await this.refreshHealth();
    this.registerInterval(
      window.setInterval(() => {
        void this.refreshHealth();
      }, HEALTH_POLL_INTERVAL_MS),
    );
  }

  onunload(): void {
    this.statusBarEl = null;
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as Partial<ClaudeMemSettings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded ?? {});
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async refreshHealth(): Promise<void> {
    const status = await this.client.checkHealth();
    if (!this.statusBarEl) return;

    this.statusBarEl.removeClass("is-online");
    this.statusBarEl.removeClass("is-offline");
    if (status.ok) {
      this.statusBarEl.addClass("is-online");
      this.statusBarEl.setText("Claude-Mem: online");
      this.statusBarEl.setAttribute(
        "aria-label",
        `Claude-Mem worker online (${this.client.getProjectScope()})`,
      );
    } else {
      this.statusBarEl.addClass("is-offline");
      this.statusBarEl.setText("Claude-Mem: offline");
      this.statusBarEl.setAttribute(
        "aria-label",
        status.error ?? "Claude-Mem worker offline",
      );
    }
  }

  private async showHealthNotice(): Promise<void> {
    const status = await this.client.checkHealth();
    await this.refreshHealth();
    if (status.ok) {
      new Notice(
        `Claude-Mem worker online (project: ${this.client.getProjectScope()}).`,
      );
    } else {
      new Notice(
        `Claude-Mem worker offline (${status.error ?? "unreachable"}).`,
      );
    }
  }

  private async saveEditorSelection(
    editor: Editor,
    ctx: MarkdownView | MarkdownFileInfo,
  ): Promise<void> {
    const selected = editor.getSelection().trim();
    if (!selected) {
      new Notice("Select text in the note before saving to Claude-Mem.");
      return;
    }

    const noteTitle = ctx.file?.basename;
    const notePath = ctx.file?.path;
    const result = await this.client.saveMemory({
      text: selected,
      title: noteTitle,
      notePath,
    });

    if (result.ok) {
      new Notice(
        `Saved selection to Claude-Mem (${this.client.getProjectScope()}).`,
      );
    } else if (result.offline) {
      new Notice("Claude-Mem worker is offline. Selection was not saved.");
    } else {
      new Notice(result.error ?? "Failed to save selection to Claude-Mem.");
    }
  }
}
