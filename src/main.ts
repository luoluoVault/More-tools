import { App, Editor, EditorChange, MarkdownView, Menu, Plugin, PluginSettingTab, Setting, WorkspaceLeaf, debounce } from "obsidian";
import { spaceLines } from "./spacing";
import { FOLD_VIEW, FoldView } from "./fold/view";
import type { Pick } from "./fold/ai";

// Obsidian stores its interface language in localStorage ("zh", "zh-TW", "en", ...).
const lang = window.localStorage.getItem("language") ?? "en";
const SPACING_NAME =
	lang === "zh" ? "中英文之间加空格" : lang === "zh-TW" ? "中英文之間加空格" : "Add spaces between Chinese and English";

interface Settings {
	apiKey: string;
	baseUrl: string;
	model: string;
	lastLevel: 1 | 2 | 3 | 4;
	/** AI picks by paragraph hash: [key sentence numbers, core sentence number]. */
	picks: Record<string, [number[], number]>;
}

const DEFAULTS: Settings = {
	apiKey: "",
	baseUrl: "https://api.deepseek.com",
	model: "deepseek-chat",
	lastLevel: 2,
	picks: {},
};

export default class MoreToolsPlugin extends Plugin {
	settings: Settings = { ...DEFAULTS };
	cache = new Map<string, Pick>();
	private headerButtons = new WeakSet<MarkdownView>();
	private headerEls: HTMLElement[] = [];

	async onload() {
		const data = (await this.loadData()) as Partial<Settings> | null;
		this.settings = { ...DEFAULTS, ...data, picks: data?.picks ?? {} };
		for (const [hash, [key, core]] of Object.entries(this.settings.picks)) this.cache.set(hash, { key, core });

		this.registerView(FOLD_VIEW, (leaf) => new FoldView(leaf, this));
		this.addSettingTab(new MoreToolsSettingTab(this.app, this));

		this.addCommand({
			id: "fold-read",
			name: "折叠阅读",
			icon: "layers",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (!view?.file) return false;
				if (!checking) this.openFold(view.leaf, view.file.path);
				return true;
			},
		});

		// A one-tap button in the header of every note, on desktop and mobile.
		const addButtons = () =>
			this.app.workspace.iterateAllLeaves((leaf) => {
				const view = leaf.view;
				if (!(view instanceof MarkdownView) || this.headerButtons.has(view)) return;
				this.headerButtons.add(view);
				this.headerEls.push(
					view.addAction("layers", "折叠阅读", () => {
						if (view.file) this.openFold(view.leaf, view.file.path);
					}),
				);
			});
		this.app.workspace.onLayoutReady(addButtons);
		this.registerEvent(this.app.workspace.on("layout-change", addButtons));

		this.addCommand({
			id: "add-cjk-spacing",
			name: SPACING_NAME,
			icon: "space",
			editorCallback: (editor) => this.addSpacing(editor),
		});

		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu: Menu, editor: Editor) => {
				menu.addItem((item) =>
					item
						.setTitle(SPACING_NAME)
						.setIcon("space")
						.onClick(() => this.addSpacing(editor)),
				);
			}),
		);
	}

	onunload() {
		this.headerEls.forEach((el) => el.remove());
	}

	private openFold(leaf: WorkspaceLeaf, path: string) {
		leaf.setViewState({ type: FOLD_VIEW, state: { file: path, level: this.settings.lastLevel }, active: true });
	}

	openSettings() {
		const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
		setting?.open();
		setting?.openTabById(this.manifest.id);
	}

	addPicks(picks: Map<string, Pick>) {
		for (const [hash, pick] of picks) {
			this.cache.set(hash, pick);
			this.settings.picks[hash] = [pick.key, pick.core];
		}
		this.saveSoon();
	}

	rememberLevel(level: 1 | 2 | 3 | 4) {
		this.settings.lastLevel = level;
		this.saveSoon();
	}

	saveSoon = debounce(() => this.saveData(this.settings), 1000, true);

	/** Spaces the selected lines, or the whole note when nothing is selected. Undo reverts it in one step. */
	private addSpacing(editor: Editor) {
		const lines = editor.getValue().split("\n");
		const spaced = spaceLines(lines);

		let from = 0;
		let to = lines.length - 1;
		if (editor.somethingSelected()) {
			const sel = editor.listSelections();
			from = Math.min(...sel.map((s) => Math.min(s.anchor.line, s.head.line)));
			to = Math.max(...sel.map((s) => Math.max(s.anchor.line, s.head.line)));
		}

		const changes: EditorChange[] = [];
		for (let i = from; i <= to; i++) {
			if (spaced[i] !== lines[i]) {
				changes.push({
					from: { line: i, ch: 0 },
					to: { line: i, ch: lines[i].length },
					text: spaced[i],
				});
			}
		}
		if (changes.length > 0) editor.transaction({ changes });
	}
}

class MoreToolsSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: MoreToolsPlugin,
	) {
		super(app, plugin);
	}

	display() {
		const { containerEl } = this;
		containerEl.empty();
		new Setting(containerEl).setName("折叠阅读").setHeading();

		new Setting(containerEl)
			.setName("DeepSeek 密钥")
			.setDesc("在 platform.deepseek.com 的 API keys 页面创建。")
			.addText((t) => {
				t.inputEl.type = "password";
				t.setPlaceholder("sk-...")
					.setValue(this.plugin.settings.apiKey)
					.onChange((v) => {
						this.plugin.settings.apiKey = v.trim();
						this.plugin.saveSoon();
					});
			});

		new Setting(containerEl).setName("模型").addText((t) =>
			t
				.setPlaceholder(DEFAULTS.model)
				.setValue(this.plugin.settings.model)
				.onChange((v) => {
					this.plugin.settings.model = v.trim() || DEFAULTS.model;
					this.plugin.saveSoon();
				}),
		);

		new Setting(containerEl)
			.setName("接口地址")
			.setDesc("换用其他兼容 OpenAI 的服务时才需要改。")
			.addText((t) =>
				t
					.setPlaceholder(DEFAULTS.baseUrl)
					.setValue(this.plugin.settings.baseUrl)
					.onChange((v) => {
						this.plugin.settings.baseUrl = v.trim() || DEFAULTS.baseUrl;
						this.plugin.saveSoon();
					}),
			);
	}
}
