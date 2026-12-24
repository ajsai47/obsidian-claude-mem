import { App, MarkdownView, Modal, Notice } from "obsidian";
import { ClaudeMemClient, formatObservationMarkdown } from "./client";
import type { SearchObservation } from "./types";

export class ClaudeMemSearchModal extends Modal {
  private queryInputEl!: HTMLInputElement;
  private bannerEl!: HTMLElement;
  private resultsEl!: HTMLElement;

  constructor(
    app: App,
    private readonly client: ClaudeMemClient,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();

    const project = this.client.getProjectScope() || "(none)";
    contentEl.createEl("h2", { text: `Claude-Mem search (${project})` });

    const controls = contentEl.createDiv({ cls: "claude-mem-modal-controls" });
    this.queryInputEl = controls.createEl("input", {
      type: "text",
      cls: "claude-mem-search-input",
      attr: { placeholder: "Search vault memory..." },
    });
    const searchBtn = controls.createEl("button", {
      text: "Search",
      cls: "mod-cta",
    });

    this.bannerEl = contentEl.createDiv({ cls: "claude-mem-status-banner" });
    this.bannerEl.setText(
      "Step 1 searches the compact index; timeline and full notes load only when selected.",
    );

    this.resultsEl = contentEl.createDiv({ cls: "claude-mem-results" });

    searchBtn.addEventListener("click", () => {
      void this.runSearch();
    });
    this.queryInputEl.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void this.runSearch();
      }
    });

    this.queryInputEl.focus();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async runSearch(): Promise<void> {
    const query = this.queryInputEl.value;
    this.resultsEl.empty();
    this.bannerEl.removeClass("is-offline");
    this.bannerEl.setText("Searching local Claude-Mem worker...");

    const outcome = await this.client.searchIndex(query);
    if (!outcome.ok) {
      this.bannerEl.addClass("is-offline");
      if (outcome.offline) {
        this.bannerEl.setText(
          "Claude-Mem worker is offline at the configured URL. Start the worker or verify settings.",
        );
      } else {
        this.bannerEl.setText(outcome.error ?? "Search failed.");
      }
      return;
    }

    if (outcome.source === "semantic" && outcome.observations.length === 0) {
      this.bannerEl.setText("Semantic fallback index");
      if (outcome.semanticContext) {
        const card = this.resultsEl.createDiv({ cls: "claude-mem-card" });
        const body = card.createDiv({ cls: "claude-mem-card-body" });
        body.setText(outcome.semanticContext);
        const actions = card.createDiv({ cls: "claude-mem-card-actions" });
        const insertBtn = actions.createEl("button", {
          text: "Insert into note",
        });
        insertBtn.addEventListener("click", () => {
          this.insertTextIntoActiveNote(`${outcome.semanticContext}\n`);
        });
      } else {
        this.bannerEl.setText("No matching observations found.");
      }
      return;
    }

    if (outcome.observations.length === 0) {
      this.bannerEl.setText("No matching observations found.");
      return;
    }

    this.bannerEl.setText(
      `Found ${outcome.observations.length} observation(s) via ${outcome.source.toUpperCase()}.`,
    );
    for (const obs of outcome.observations) {
      this.renderObservationCard(obs);
    }
  }

  private renderObservationCard(obs: SearchObservation): void {
    const card = this.resultsEl.createDiv({ cls: "claude-mem-card" });
    const header = card.createDiv({ cls: "claude-mem-card-header" });
    header.createSpan({
      cls: "claude-mem-card-title",
      text: obs.title,
    });
    const metaLabel = [
      `#${obs.id}`,
      obs.type,
      obs.created_at,
    ]
      .filter((part): part is string => Boolean(part))
      .join(" · ");
    header.createSpan({
      cls: "claude-mem-card-meta",
      text: metaLabel,
    });

    if (obs.subtitle) {
      card.createDiv({
        cls: "claude-mem-card-body",
        text: obs.subtitle,
      });
    }

    const actions = card.createDiv({ cls: "claude-mem-card-actions" });
    const timelineBtn = actions.createEl("button", { text: "Timeline" });
    const insertBtn = actions.createEl("button", {
      text: "Insert into note",
      cls: "mod-cta",
    });

    const detailContainer = card.createDiv();

    timelineBtn.addEventListener("click", () => {
      void this.loadTimelineInto(obs.id, detailContainer);
    });
    insertBtn.addEventListener("click", () => {
      void this.fetchAndInsertObservation(obs.id);
    });
  }

  private async loadTimelineInto(
    anchorId: number,
    container: HTMLElement,
  ): Promise<void> {
    container.empty();
    const loading = container.createDiv({
      cls: "claude-mem-timeline-list",
      text: "Loading chronological timeline...",
    });

    const outcome = await this.client.getTimeline(anchorId);
    container.empty();

    if (!outcome.ok) {
      container.createDiv({
        cls: "claude-mem-timeline-list",
        text: outcome.offline
          ? "Worker offline while loading timeline."
          : outcome.error ?? "Timeline unavailable.",
      });
      return;
    }

    if (outcome.entries.length === 0) {
      loading.setText("No adjacent timeline entries found.");
      container.appendChild(loading);
      return;
    }

    const list = container.createDiv({ cls: "claude-mem-timeline-list" });
    for (const entry of outcome.entries) {
      const cls = entry.isAnchor
        ? "claude-mem-timeline-item is-anchor"
        : "claude-mem-timeline-item";
      const label = [
        `#${entry.id}`,
        entry.title ?? "",
        entry.created_at ? `(${entry.created_at})` : "",
      ]
        .filter((part) => part.length > 0)
        .join(" ");
      list.createDiv({ cls, text: label });
    }
  }

  private async fetchAndInsertObservation(id: number): Promise<void> {
    const batch = await this.client.getObservationsBatch([id]);
    if (!batch.ok) {
      new Notice(
        batch.offline
          ? "Claude-Mem worker is offline."
          : batch.error ?? "Failed to fetch full observation.",
      );
      return;
    }
    const record = batch.observations[0];
    if (!record) {
      new Notice("Observation not found in the active project scope.");
      return;
    }
    this.insertTextIntoActiveNote(formatObservationMarkdown(record));
  }

  private insertTextIntoActiveNote(markdown: string): void {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) {
      new Notice("Open a Markdown note to insert memory.");
      return;
    }
    view.editor.replaceSelection(markdown);
    new Notice("Inserted memory into active note.");
    this.close();
  }
}
