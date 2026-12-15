import { App, Editor, EditorChange, MarkdownView, Menu, Platform, Plugin, PluginSettingTab, Setting, ToggleComponent, debounce, setIcon } from "obsidian";
import type { Extension } from "@codemirror/state";
import { spaceLines } from "./spacing";
import { EditorView } from "@codemirror/view";
import { Fold, Level, createFold } from "./fold/editor";
import type { Pick } from "./fold/ai";
import { IosUi } from "./ios/ui";
import { fadeInText, smoothCaret, typewriterScroll } from "./ios/motion";
import { FocusMode, focusParagraph, focusToggled } from "./focus";
import { colourSettingsList } from "./settings-icons";
import { openParagraphMenu, paragraphMenu } from "./paragraph-menu";
import { Sample, SampleKind } from "./settings-preview";

// Obsidian stores its interface language in localStorage ("zh", "zh-TW", "en", ...).
const lang = window.localStorage.getItem("language") ?? "en";
const SPACING_NAME =
	lang === "zh" ? "中英文之间加空格" : lang === "zh-TW" ? "中英文之間加空格" : "Add spaces between Chinese and English";

interface Settings {
	apiKey: string;
	baseUrl: string;
	model: string;
	/** Psyche-style typography for notes. */
	psyche: boolean;
	/** The phone interface and note styling merged in from the bounce-scroll plugin. */
	ios: boolean;
	/** With the phone interface: the caret glides from place to place. */
	caretGlide: boolean;
	/** With the phone interface: text you type fades in. */
	textFade: boolean;
	/** With the caret glide: the caret stays lit while typing and blinks softly after a pause. */
	calmBlink: boolean;
	/** With the phone interface: the line being written stays a little below the middle of the screen. */
	typewriter: boolean;
	/** Notes pinned to the top of their folder by swiping right in the file list. */
	pinned: string[];
	/** Obsidian's API version at the last start, to run the health check after an update. */
	lastApiVersion?: string;
	/** Obsidian's view defaults saved by the old "one view" option (1.3–1.5), restored once. */
	savedViewConfig?: { defaultViewMode: unknown; livePreview: unknown } | null;
	lastLevel: Level;
	/** Notes left folded, and at which level. */
	folded: Record<string, Level>;
	/** AI picks by paragraph hash: [key sentence numbers, core sentence number, on the main line (1) or not (0)]. */
	picks: Record<string, [number[], number, number?]>;
	/** How often each settings page was opened, for the 常用 group at the top of the settings list. */
	settingsUse: Record<string, number>;
}

const DEFAULTS: Settings = {
	apiKey: "",
	baseUrl: "https://api.deepseek.com",
	model: "deepseek-chat",
	psyche: true,
	ios: true,
	caretGlide: true,
	textFade: true,
	calmBlink: true,
	typewriter: true,
	pinned: [],
	lastLevel: 2,
	folded: {},
	picks: {},
	settingsUse: {},
};

/** AI picks kept in the settings file, about 40 bytes each. */
const MAX_PICKS = 3000;

export default class MoreToolsPlugin extends Plugin {
	settings: Settings = { ...DEFAULTS };
	cache = new Map<string, Pick>();
	private fold!: Fold;
	private headerButtons = new WeakSet<MarkdownView>();
	private headerEls: HTMLElement[] = [];
	private ui: IosUi | null = null;
	/** Editor extensions that belong to the phone interface; emptied when it is switched off. */
	private iosExtensions: Extension[] = [];
	/** 专注写作, and the side panels it closed, to open them again afterwards. */
	focus = new FocusMode((on) => this.onFocusChange(on));
	private reopenSplits: { expand(): void }[] = [];

	async onload() {
		const data = (await this.loadData()) as Partial<Settings> | null;
		this.settings = { ...DEFAULTS, ...data, picks: data?.picks ?? {}, folded: data?.folded ?? {}, pinned: data?.pinned ?? [], settingsUse: data?.settingsUse ?? {} };
		if (!data || !("pinned" in data)) await this.importBounceScroll();
		// Picks from before 1.12 say nothing about the main line: they are asked for again.
		for (const [hash, [key, core, spine]] of Object.entries(this.settings.picks)) {
			if (spine === undefined) delete this.settings.picks[hash];
			else this.cache.set(hash, { key, core, spine: spine === 1 });
		}
		if (this.cache.size > MAX_PICKS) {
			this.prunePicks();
			this.saveSoon();
		}
		// The 标题 level (4) is gone: notes left there open at 骨架.
		if ((this.settings.lastLevel as number) > 3) this.settings.lastLevel = 3;
		for (const [path, level] of Object.entries(this.settings.folded)) if ((level as number) > 3) this.settings.folded[path] = 3;

		this.restoreViewDefaults();

		// A phone can close Obsidian in the background without unloading plugins: save what is
		// waiting as soon as the app leaves the screen.
		this.registerDomEvent(document, "visibilitychange", () => {
			if (document.visibilityState === "hidden") this.saveNow();
		});

		document.body.toggleClass("mt-psyche", this.settings.psyche);

		this.fold = createFold(this);
		this.registerEditorExtension(this.fold.extension);
		this.addSettingTab(new MoreToolsSettingTab(this.app, this));

		this.registerEditorExtension(this.iosExtensions);
		this.registerEditorExtension(focusParagraph);
		this.registerEditorExtension(paragraphMenu(this.app));
		this.register(colourSettingsList(this.app, { use: () => this.settings.settingsUse, save: () => this.saveSoon() }));
		await this.retireBounceScroll();
		this.setIos(this.settings.ios);
		this.addCommand({
			id: "pick-sections-for-ai",
			name: "挑几段发给 AI（按标题勾选、复制）",
			icon: "copy-check",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!this.ui || !file || file.extension !== "md") return false;
				if (!checking) void this.ui.openPickSections(file);
				return true;
			},
		});
		this.addCommand({
			id: "health-check",
			name: "体检（检查哪些效果失灵了）",
			checkCallback: (checking) => {
				const run = this.ui?.runHealthCheck;
				if (!run) return false;
				if (!checking) run();
				return true;
			},
		});

		this.addCommand({
			id: "fold-toggle",
			name: "折叠阅读：开 / 关",
			icon: "layers",
			editorCallback: (_editor, ctx) => {
				if (ctx instanceof MarkdownView) this.toggleFold(ctx);
			},
		});
		(["原文", "关键句", "骨架"] as const).forEach((name, i) =>
			this.addCommand({
				id: `fold-level-${i + 1}`,
				name: `折叠到${name}`,
				editorCallback: (_editor, ctx) => {
					const cm = ctx instanceof MarkdownView ? this.cmOf(ctx) : null;
					if (cm) this.fold.setLevel(cm, (i + 1) as Level);
				},
			}),
		);

		this.addCommand({
			id: "focus-writing",
			name: "专注写作：开 / 关",
			icon: "focus",
			callback: () => this.toggleFocus(),
		});

		// One-tap buttons in the header of every note, on desktop and mobile.
		const addButtons = () =>
			this.app.workspace.iterateAllLeaves((leaf) => {
				const view = leaf.view;
				if (!(view instanceof MarkdownView) || this.headerButtons.has(view)) return;
				this.headerButtons.add(view);
				this.headerEls.push(view.addAction("focus", "专注写作", () => this.toggleFocus(view)));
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

		// On a phone the header has little room, so focus mode is also in the note's ⋯ menu.
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu: Menu, _file, source: string, leaf) => {
				if (source !== "more-options") return;
				const view = leaf?.view instanceof MarkdownView ? leaf.view : undefined;
				menu.addItem((item) =>
					item
						.setTitle(this.focus.on ? "退出专注写作" : "专注写作")
						.setIcon("focus")
						.onClick(() => this.toggleFocus(view)),
				);
			}),
		);

		this.addCommand({
			id: "paragraph-menu",
			name: "段落菜单",
			icon: "pilcrow",
			editorCallback: (editor) => this.paragraphMenuAtCursor(editor),
		});

		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu: Menu, editor: Editor) => {
				menu.addItem((item) =>
					item
						.setTitle("段落菜单")
						.setIcon("pilcrow")
						// After this menu has closed, so the two do not overlap.
						.onClick(() => window.setTimeout(() => this.paragraphMenuAtCursor(editor), 50)),
				);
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
		// A change made in the last second would otherwise be lost.
		this.saveNow();
		document.body.removeClass("mt-psyche");
		document.body.removeClass("mt-calm-blink");
		this.focus.destroy();
		this.headerEls.forEach((el) => el.remove());
	}

	/** The 段落菜单 for the paragraph the cursor is in, beside the cursor. */
	private paragraphMenuAtCursor(editor: Editor) {
		const view = (editor as unknown as { cm?: EditorView }).cm;
		if (!view) return;
		const head = view.state.selection.main.head;
		const c = view.coordsAtPos(head) ?? { left: 40, bottom: 120 };
		openParagraphMenu(this.app, view, view.state.doc.lineAt(head).number, { x: c.left, y: c.bottom + 4 });
	}

	/** Focus mode writes in the editor, so a note in reading view switches to editing first. */
	private async toggleFocus(view?: MarkdownView) {
		const v = view ?? this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!this.focus.on && v && v.getMode() === "preview") {
			await v.setState({ ...v.getState(), mode: "source" }, { history: false });
		}
		this.focus.toggle();
		if (this.focus.on && v) v.editor.focus();
	}

	/** Side panels close for focus mode and open again after it, if they were open. */
	private onFocusChange(on: boolean) {
		// Every open editor marks (or stops marking) the paragraph being written.
		this.app.workspace.iterateAllLeaves((leaf) => {
			const cm = (leaf.view as unknown as { editor?: { cm?: { dispatch(t: unknown): void } } }).editor?.cm;
			try {
				cm?.dispatch({ effects: focusToggled.of(null) });
			} catch {
				// an editor that is being taken down: nothing to mark
			}
		});
		type Split = { collapsed?: boolean; collapse(): void; expand(): void };
		const ws = this.app.workspace as unknown as { leftSplit?: Split; rightSplit?: Split };
		if (on) {
			this.reopenSplits = [];
			for (const split of [ws.leftSplit, ws.rightSplit]) {
				if (split && split.collapsed === false) {
					split.collapse();
					this.reopenSplits.push(split);
				}
			}
		} else {
			// On a phone the side panels are drawers: leave them shut.
			if (!Platform.isMobile) this.reopenSplits.forEach((s) => s.expand());
			this.reopenSplits = [];
		}
	}

	/** Turns the phone interface and note styling on or off. */
	setIos(on: boolean) {
		if (on && !this.ui) {
			this.ui = new IosUi(this);
			this.addChild(this.ui);
		} else if (!on && this.ui) {
			this.removeChild(this.ui);
			this.ui = null;
		} else return;
		this.setEditorMotion();
	}

	/** Rebuilds the phone interface's editor extensions after it or one of its motions is switched. */
	setEditorMotion() {
		this.iosExtensions.length = 0;
		if (this.ui) {
			// Lets the text run on behind the keyboard toolbar and still scroll clear of it.
			if (Platform.isMobile) this.iosExtensions.push(EditorView.scrollMargins.of(() => ({ bottom: 60 })));
			if (this.settings.caretGlide) this.iosExtensions.push(smoothCaret);
			if (this.settings.textFade) this.iosExtensions.push(fadeInText);
			if (this.settings.typewriter) this.iosExtensions.push(typewriterScroll);
		}
		document.body.toggleClass("mt-calm-blink", !!this.ui && this.settings.caretGlide && this.settings.calmBlink);
		this.app.workspace.updateOptions();
	}

	/** Pins and the last seen Obsidian version, from the bounce-scroll plugin this replaces. */
	private async importBounceScroll() {
		try {
			const path = `${this.app.vault.configDir}/plugins/bounce-scroll/data.json`;
			if (!(await this.app.vault.adapter.exists(path))) return;
			const old = JSON.parse(await this.app.vault.adapter.read(path)) as { pinned?: unknown; lastApiVersion?: unknown };
			if (Array.isArray(old.pinned)) this.settings.pinned = old.pinned.filter((p): p is string => typeof p === "string");
			if (typeof old.lastApiVersion === "string") this.settings.lastApiVersion = old.lastApiVersion;
			this.saveSoon();
		} catch (e) {
			console.error(e);
		}
	}

	/** Its features live here now; running both would bounce, swipe and restyle everything twice. */
	private async retireBounceScroll() {
		const plugins = (this.app as unknown as { plugins?: { enabledPlugins?: Set<string>; disablePluginAndSave?(id: string): Promise<unknown> } }).plugins;
		if (!plugins?.enabledPlugins?.has("bounce-scroll") || !plugins.disablePluginAndSave) return;
		try {
			await plugins.disablePluginAndSave("bounce-scroll");
		} catch (e) {
			console.error(e);
		}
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

	/** Earlier versions could switch the reading view off; put Obsidian's own defaults back. */
	private restoreViewDefaults() {
		const saved = this.settings.savedViewConfig;
		const vault = this.app.vault as unknown as { setConfig?: (key: string, value: unknown) => void };
		if (saved && typeof vault.setConfig === "function") {
			vault.setConfig("defaultViewMode", saved.defaultViewMode ?? "source");
			vault.setConfig("livePreview", saved.livePreview ?? true);
		}
		const data = this.settings as unknown as Record<string, unknown>;
		if ("savedViewConfig" in data || "singleView" in data) {
			delete data.savedViewConfig;
			delete data.singleView;
			this.saveSoon();
		}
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
			this.cache.delete(hash);
			this.cache.set(hash, pick);
			this.settings.picks[hash] = [pick.key, pick.core, pick.spine ? 1 : 0];
		}
		this.prunePicks();
		this.saveSoon();
	}

	/** Paragraphs in the note being read: move their picks to the back of the line, so the
	 *  ones cleared out first are those no open note has used for the longest time. */
	touchPicks(hashes: string[]) {
		for (const hash of hashes) {
			const pick = this.cache.get(hash);
			if (!pick) continue;
			this.cache.delete(hash);
			this.cache.set(hash, pick);
		}
	}

	/** Every edit to a paragraph leaves its old pick behind. Keep the newest MAX_PICKS so the
	 *  settings file stops growing; a paragraph whose pick was cleared out is simply asked again. */
	private prunePicks() {
		let extra = this.cache.size - MAX_PICKS;
		if (extra <= 0) return;
		for (const hash of this.cache.keys()) {
			if (extra-- <= 0) break;
			this.cache.delete(hash);
			delete this.settings.picks[hash];
		}
	}

	/** Something changed since the last save. */
	private unsaved = false;
	private saveLater = debounce(() => this.saveNow(), 1000, true);

	/** Saves the settings a second after the last change. */
	saveSoon = () => {
		this.unsaved = true;
		this.saveLater();
	};

	/** Saves at once if anything is waiting to be saved. */
	saveNow() {
		if (!this.unsaved) return;
		this.unsaved = false;
		this.saveLater.cancel();
		this.saveData(this.settings).catch((e) => console.error(e));
	}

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

	private samples: Sample[] = [];

	hide() {
		this.samples.forEach((x) => x.stop());
		this.samples = [];
	}

	display() {
		const { containerEl } = this;
		this.hide();
		containerEl.empty();
		containerEl.addClass("mt-settings");
		const s = this.plugin.settings;

		// Laid out like iPhone Settings: a grey caption, a rounded card of rows, a note under it.
		const group = (title: string, foot?: string) => {
			containerEl.createDiv({ cls: "mt-set-title", text: title });
			const card = containerEl.createDiv("mt-set-group");
			if (foot) containerEl.createDiv({ cls: "mt-set-foot", text: foot });
			return card;
		};
		const row = (card: HTMLElement, icon: string, color: string, name: string, desc?: string) => {
			const set = new Setting(card).setName(name);
			if (desc) set.setDesc(desc);
			const ico = document.createElement("div");
			ico.className = "mt-set-ico";
			ico.style.backgroundColor = color;
			setIcon(ico, icon);
			set.settingEl.prepend(ico);
			return set;
		};
		const sample = (set: Setting, kind: SampleKind, on: boolean) => {
			const x = new Sample(kind, on);
			set.descEl.appendChild(x.el);
			this.samples.push(x);
			return x;
		};

		const type = group("排版");
		row(type, "type", "#FF9500", "Psyche 排版", "字体、字号、行距和段距照 psyche.co 的文章页。").addToggle((t) =>
			t.setValue(s.psyche).onChange((v) => {
				s.psyche = v;
				document.body.toggleClass("mt-psyche", v);
				this.plugin.saveSoon();
			}),
		);

		// The typing rows only work with 更好的页面 on (and the calm blink with the glide on):
		// otherwise they are greyed out and cannot be switched.
		const deps: { set: Setting; toggle?: ToggleComponent; needs: () => boolean }[] = [];
		const refresh = () => {
			for (const d of deps) {
				const ok = d.needs();
				d.set.settingEl.toggleClass("is-off", !ok);
				d.toggle?.setDisabled(!ok);
			}
		};

		const page = group("页面");
		row(page, "smartphone", "#007AFF", "更好的页面", "回弹滚动、文件列表侧滑置顶和删除、液态玻璃、从按钮长出来的菜单、标题下的信息行，以及表格、复选框、引用等正文美化。").addToggle((t) =>
			t.setValue(s.ios).onChange((v) => {
				s.ios = v;
				this.plugin.setIos(v);
				this.plugin.saveSoon();
				refresh();
			}),
		);

		const typing = group("打字手感", "这一组要先打开「更好的页面」。想专心写的时候，点笔记右上角的专注按钮，或在命令面板搜「专注写作」。");
		const motion = (
			icon: string,
			color: string,
			name: string,
			desc: string,
			kind: SampleKind,
			key: "caretGlide" | "textFade" | "calmBlink" | "typewriter",
			needs: () => boolean,
		) => {
			const set = row(typing, icon, color, name, desc);
			const x = sample(set, kind, s[key]);
			set.addToggle((t) => {
				t.setValue(s[key]).onChange((v) => {
					s[key] = v;
					x.set(v);
					this.plugin.setEditorMotion();
					this.plugin.saveSoon();
					refresh();
				});
				deps.push({ set, toggle: t, needs });
			});
		};
		motion("text-cursor-input", "#AF52DE", "光标滑动", "打字和点按时，光标滑到新位置，而不是一下跳过去；用输入法打中文时也一样。", "glide", "caretGlide", () => s.ios);
		motion("sparkles", "#FF2D55", "文字淡入", "打出来的字从浅到深显出来。用输入法打中文时，选好字上屏后才淡入。", "fade", "textFade", () => s.ios);
		motion("timer", "#5856D6", "光标停手才闪", "打字时光标一直亮着，停手半秒后才柔和地一明一暗。要先打开「光标滑动」。", "calm", "calmBlink", () => s.ios && s.caretGlide);
		motion("scroll-text", "#34C759", "打字机滚动", "正在写的那一行停在屏幕中间偏下，不再贴着键盘往下挤；写到笔记末尾也能往上走。", "typewriter", "typewriter", () => s.ios);
		refresh();

		const fold = group("折叠阅读", "在 platform.deepseek.com 的 API keys 页面创建密钥。换用其他兼容 OpenAI 的服务时，才需要改模型和接口地址。");
		row(fold, "key-round", "#FFCC00", "DeepSeek 密钥").addText((t) => {
			t.inputEl.type = "password";
			t.setPlaceholder("sk-...")
				.setValue(s.apiKey)
				.onChange((v) => {
					s.apiKey = v.trim();
					this.plugin.saveSoon();
				});
		});
		row(fold, "cpu", "#5AC8FA", "模型").addText((t) =>
			t
				.setPlaceholder(DEFAULTS.model)
				.setValue(s.model)
				.onChange((v) => {
					s.model = v.trim() || DEFAULTS.model;
					this.plugin.saveSoon();
				}),
		);
		row(fold, "link", "#8E8E93", "接口地址").addText((t) =>
			t
				.setPlaceholder(DEFAULTS.baseUrl)
				.setValue(s.baseUrl)
				.onChange((v) => {
					s.baseUrl = v.trim() || DEFAULTS.baseUrl;
					this.plugin.saveSoon();
				}),
		);
	}
}
