import { App, PluginSettingTab, Setting } from "obsidian";
import type ClaudeMemPlugin from "./main";
import { DEFAULT_SETTINGS } from "./types";

export class ClaudeMemSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: ClaudeMemPlugin,
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Worker URL")
      .setDesc("Local Claude-Mem HTTP worker endpoint.")
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS.workerUrl)
          .setValue(this.plugin.settings.workerUrl)
          .onChange(async (value) => {
            this.plugin.settings.workerUrl =
              value.trim() || DEFAULT_SETTINGS.workerUrl;
            await this.plugin.saveSettings();
            await this.plugin.refreshHealth();
          }),
      );

    new Setting(containerEl)
      .setName("Local API token")
      .setDesc(
        "Optional token sent via X-Claude-Mem-Token and Authorization Bearer headers.",
      )
      .addText((text) => {
        text.inputEl.type = "password";
        return text
          .setPlaceholder("Leave blank if local auth is disabled")
          .setValue(this.plugin.settings.localApiToken)
          .onChange(async (value) => {
            this.plugin.settings.localApiToken = value.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Project scope")
      .setDesc(
        `Overrides the project name used to isolate memory. Defaults to vault name (${this.app.vault.getName()}).`,
      )
      .addText((text) =>
        text
          .setPlaceholder(this.app.vault.getName())
          .setValue(this.plugin.settings.projectOverride)
          .onChange(async (value) => {
            this.plugin.settings.projectOverride = value.trim();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl).setName("Behavior").setHeading();

    new Setting(containerEl)
      .setName("Search result limit")
      .setDesc("Maximum index observations returned per search (1-50).")
      .addText((text) =>
        text
          .setPlaceholder(String(DEFAULT_SETTINGS.searchLimit))
          .setValue(String(this.plugin.settings.searchLimit))
          .onChange(async (value) => {
            const parsed = Number.parseInt(value, 10);
            if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 50) {
              this.plugin.settings.searchLimit = parsed;
              await this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("Timeline window")
      .setDesc(
        "Number of observations fetched before and after a timeline anchor.",
      )
      .addText((text) =>
        text
          .setPlaceholder(String(DEFAULT_SETTINGS.timelineDepthBefore))
          .setValue(String(this.plugin.settings.timelineDepthBefore))
          .onChange(async (value) => {
            const parsed = Number.parseInt(value, 10);
            if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 25) {
              this.plugin.settings.timelineDepthBefore = parsed;
              this.plugin.settings.timelineDepthAfter = parsed;
              await this.plugin.saveSettings();
            }
          }),
      );
  }
}
