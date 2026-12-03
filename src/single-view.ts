// One view for every note: live preview, where you read and edit in the same layout.
// The reading view is switched off, so the layout never jumps between two versions.

import { MarkdownView, Plugin } from "obsidian";

interface VaultConfig {
	getConfig(key: string): unknown;
	setConfig(key: string, value: unknown): void;
}

type Saved = { defaultViewMode: unknown; livePreview: unknown } | null;

export class SingleView {
	private hidden = new Set<HTMLElement>();
	private on = false;

	constructor(
		private plugin: Plugin,
		/** Obsidian's own defaults before we changed them, so turning this off restores them. */
		private saved: () => Saved,
		private save: (s: Saved) => void,
	) {
		plugin.registerEvent(plugin.app.workspace.on("layout-change", () => this.apply()));
		plugin.app.workspace.onLayoutReady(() => this.apply());
	}

	private get vault(): VaultConfig | null {
		const v = this.plugin.app.vault as unknown as Partial<VaultConfig>;
		return typeof v.getConfig === "function" && typeof v.setConfig === "function" ? (v as VaultConfig) : null;
	}

	setEnabled(on: boolean) {
		this.on = on;
		const vault = this.vault;
		if (on) {
			// New tabs open in editing view, as live preview.
			if (vault) {
				if (!this.saved()) {
					this.save({ defaultViewMode: vault.getConfig("defaultViewMode"), livePreview: vault.getConfig("livePreview") });
				}
				vault.setConfig("defaultViewMode", "source");
				vault.setConfig("livePreview", true);
			}
			this.apply();
		} else {
			const saved = this.saved();
			if (vault && saved) {
				vault.setConfig("defaultViewMode", saved.defaultViewMode ?? "source");
				vault.setConfig("livePreview", saved.livePreview ?? true);
			}
			this.save(null);
			this.restoreButtons();
		}
	}

	/** Turns any note in reading view back to live preview, and hides the button that switches views. */
	private apply() {
		if (!this.on) return;
		this.plugin.app.workspace.iterateAllLeaves((leaf) => {
			const view = leaf.view;
			if (!(view instanceof MarkdownView)) return;
			const button = (view as unknown as { modeButtonEl?: HTMLElement }).modeButtonEl;
			if (button && !this.hidden.has(button)) {
				button.hide();
				this.hidden.add(button);
			}
			if (view.getMode() === "preview") {
				const state = view.getState();
				view.leaf.setViewState({ type: "markdown", state: { ...state, mode: "source", source: false } }, { history: false });
			}
		});
	}

	private restoreButtons() {
		this.hidden.forEach((el) => el.isConnected && el.show());
		this.hidden.clear();
	}

	unload() {
		this.restoreButtons();
	}
}
