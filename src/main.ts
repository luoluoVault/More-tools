import { App, Editor, EditorChange, MarkdownView, Menu, Plugin, PluginSettingTab, Setting, WorkspaceLeaf, debounce } from "obsidian";
import { spaceLines } from "./spacing";
import type { EditorView } from "@codemirror/view";
import { Fold, Level, createFold } from "./fold/editor";
import { SingleView } from "./single-view";
import type { Pick } from "./fold/ai";

// Obsidian stores its interface language in localStorage ("zh", "zh-TW", "en", ...).
const lang = window.localStorage.getItem("language") ?? "en";
const SPACING_NAME =
	lang === "zh" ? "中英文之间加空格" : lang === "zh-TW" ? "中英文之間加空格" : "Add spaces between Chinese and English";

interface Settings {
	apiKey: string;
	baseUrl: string;
	model: string;
	/** Read and edit in one view (live preview); the reading view is switched off. */
	singleView: boolean;
	/** Psyche-style typography for notes. */
	psyche: boolean;
	savedViewConfig: { defaultViewMode: unknown; livePreview: unknown } | null;
	lastLevel: Level;
	/** Notes left folded, and at which level. */
	folded: Record<string, Level>;
	/** AI picks by paragraph hash: [key sentence numbers, core sentence number]. */
	picks: Record<string, [number[], number]>;
}

const DEFAULTS: Settings = {
	apiKey: "",
	baseUrl: "https://api.deepseek.com",
	model: "deepseek-chat",
	singleView: true,
	psyche: true,
	savedViewConfig: null,
	lastLevel: 2,
	folded: {},
	picks: {},
};

export default class MoreToolsPlugin extends Plugin {
	settings: Settings = { ...DEFAULTS };
	cache = new Map<string, Pick>();
	private fold!: Fold;
	singleView!: SingleView;
	private headerButtons = new WeakSet<MarkdownView>();
	private headerEls: HTMLElement[] = [];

	async onload() {
		const data = (await this.loadData()) as Partial<Settings> | null;
		this.settings = { ...DEFAULTS, ...data, picks: data?.picks ?? {}, folded: data?.folded ?? {} };
		for (const [hash, [key, core]] of Object.entries(this.settings.picks)) this.cache.set(hash, { key, core });

		this.singleView = new SingleView(
			this,
			() => this.settings.savedViewConfig,
			(saved) => {
				this.settings.savedViewConfig = saved;
				this.saveSoon();
			},
		);
		this.app.workspace.onLayoutReady(() => this.singleView.setEnabled(this.settings.singleView));

		document.body.toggleClass("mt-psyche", this.settings.psyche);

		this.fold = createFold(this);
		this.registerEditorExtension(this.fold.extension);
		this.addSettingTab(new MoreToolsSettingTab(this.app, this));

		this.addCommand({
			id: "fold-toggle",
			name: "折叠阅读：开 / 关",
			icon: "layers",
			editorCallback: (_editor, ctx) => {
				if (ctx instanceof MarkdownView) this.toggleFold(ctx);
			},
		});
		(["原文", "关键句", "骨架", "标题"] as const).forEach((name, i) =>
			this.addCommand({
				id: `fold-level-${i + 1}`,
				name: `折叠到${name}`,
				editorCallback: (_editor, ctx) => {
					const cm = ctx instanceof MarkdownView ? this.cmOf(ctx) : null;
					if (cm) this.fold.setLevel(cm, (i + 1) as Level);
				},
			}),
		);

		// A one-tap button in the header of every note, on desktop and mobile.
		const addButtons = () =>
			this.app.workspace.iterateAllLeaves((leaf) => {
				const view = leaf.view;
				if (!(view instanceof MarkdownView) || this.headerButtons.has(view)) return;
				this.headerButtons.add(view);
				this.headerEls.push(view.addAction("layers", "折叠阅读", () => this.toggleFold(view)));
			});
		this.app.workspace.onLayoutReady(addButtons);
		this.registerEvent(this.app.workspace.on("layout-change", addButtons));

		// Keep the remembered fold level with a note when it is renamed or deleted.
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				const level = this.settings.folded[oldPath];
				if (level === undefined) return;
				delete this.settings.folded[oldPath];
				this.settings.folded[file.path] = level;
				this.saveSoon();
			}),
		);
		this.registerEvent(
			this.app.vault.on("delete", (file) => {
				if (file.path in this.settings.folded) {
					delete this.settings.folded[file.path];
					this.saveSoon();
				}
			}),
		);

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
		document.body.removeClass("mt-psyche");
		this.singleView.unload();
		this.headerEls.forEach((el) => el.remove());
	}

	private cmOf(view: MarkdownView): EditorView | null {
		return (view.editor as unknown as { cm?: EditorView }).cm ?? null;
	}

	/** Folding works in the editor, so a note in reading view switches to editing first. */
	private async toggleFold(view: MarkdownView) {
		if (view.getMode() === "preview") {
			await view.setState({ ...view.getState(), mode: "source" }, { history: false });
		}
		const cm = this.cmOf(view);
		if (cm) this.fold.toggle(cm);
	}

	foldedLevel(path: string): Level | null {
		return this.settings.folded[path] ?? null;
	}

	rememberFold(path: string, level: Level | null) {
		if (level === null) delete this.settings.folded[path];
		else this.settings.folded[path] = level;
		this.saveSoon();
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
		new Setting(containerEl)
			.setName("阅读和编辑用同一个视图")
			.setDesc("笔记总在实时预览里打开，关掉阅读视图，排版不会在两种视图之间跳。")
			.addToggle((t) =>
				t.setValue(this.plugin.settings.singleView).onChange((v) => {
					this.plugin.settings.singleView = v;
					this.plugin.singleView.setEnabled(v);
					this.plugin.saveSoon();
				}),
			);

		new Setting(containerEl)
			.setName("Psyche 排版")
			.setDesc("字体、字号、行距和段距照 psyche.co 的文章页。")
			.addToggle((t) =>
				t.setValue(this.plugin.settings.psyche).onChange((v) => {
					this.plugin.settings.psyche = v;
					document.body.toggleClass("mt-psyche", v);
					this.plugin.saveSoon();
				}),
			);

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
