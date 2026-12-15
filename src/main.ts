import { App, Editor, EditorChange, Menu, Platform, Plugin, PluginSettingTab, Setting, ToggleComponent, debounce, setIcon } from "obsidian";
import type { Extension } from "@codemirror/state";
import { spaceLines } from "./spacing";
import { EditorView } from "@codemirror/view";
import { IosUi } from "./ios/ui";
import { fadeInText, smoothCaret, typewriterScroll } from "./ios/motion";
import { colourSettingsList } from "./settings-icons";
import { openParagraphMenu, paragraphMenu } from "./paragraph-menu";
import { Sample, SampleKind } from "./settings-preview";

// Obsidian stores its interface language in localStorage ("zh", "zh-TW", "en", ...).
const lang = window.localStorage.getItem("language") ?? "en";
const SPACING_NAME =
	lang === "zh" ? "中英文之间加空格" : lang === "zh-TW" ? "中英文之間加空格" : "Add spaces between Chinese and English";

interface Settings {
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
	/** How often each settings page was opened, for the 常用 group at the top of the settings list. */
	settingsUse: Record<string, number>;
}

const DEFAULTS: Settings = {
	psyche: true,
	ios: true,
	caretGlide: true,
	textFade: true,
	calmBlink: true,
	typewriter: true,
	pinned: [],
	settingsUse: {},
};

export default class MoreToolsPlugin extends Plugin {
	settings: Settings = { ...DEFAULTS };
	private ui: IosUi | null = null;
	/** Editor extensions that belong to the phone interface; emptied when it is switched off. */
	private iosExtensions: Extension[] = [];

	async onload() {
		const data = (await this.loadData()) as Partial<Settings> | null;
		this.settings = { ...DEFAULTS, ...data, pinned: data?.pinned ?? [], settingsUse: data?.settingsUse ?? {} };
		if (!data || !("pinned" in data)) await this.importBounceScroll();

		this.restoreViewDefaults();

		// A phone can close Obsidian in the background without unloading plugins: save what is
		// waiting as soon as the app leaves the screen.
		this.registerDomEvent(document, "visibilitychange", () => {
			if (document.visibilityState === "hidden") this.saveNow();
		});

		document.body.toggleClass("mt-psyche", this.settings.psyche);

		this.addSettingTab(new MoreToolsSettingTab(this.app, this));

		this.registerEditorExtension(this.iosExtensions);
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
			id: "add-cjk-spacing",
			name: SPACING_NAME,
			icon: "space",
			editorCallback: (editor) => this.addSpacing(editor),
		});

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
	}

	/** The 段落菜单 for the paragraph the cursor is in, beside the cursor. */
	private paragraphMenuAtCursor(editor: Editor) {
		const view = (editor as unknown as { cm?: EditorView }).cm;
		if (!view) return;
		const head = view.state.selection.main.head;
		const c = view.coordsAtPos(head) ?? { left: 40, bottom: 120 };
		openParagraphMenu(this.app, view, view.state.doc.lineAt(head).number, { x: c.left, y: c.bottom + 4 });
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

	/** Earlier versions could switch the reading view off; put Obsidian's own defaults back,
	 *  and drop settings that no longer do anything. */
	private restoreViewDefaults() {
		const saved = this.settings.savedViewConfig;
		const vault = this.app.vault as unknown as { setConfig?: (key: string, value: unknown) => void };
		if (saved && typeof vault.setConfig === "function") {
			vault.setConfig("defaultViewMode", saved.defaultViewMode ?? "source");
			vault.setConfig("livePreview", saved.livePreview ?? true);
		}
		const data = this.settings as unknown as Record<string, unknown>;
		// Also what 折叠阅读 kept (removed in 1.19): its DeepSeek key, levels and cached picks.
		const gone = ["savedViewConfig", "singleView", "apiKey", "baseUrl", "model", "lastLevel", "folded", "picks"];
		if (gone.some((k) => k in data)) {
			for (const k of gone) delete data[k];
			this.saveSoon();
		}
	}

	openSettings() {
		const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
		setting?.open();
		setting?.openTabById(this.manifest.id);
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

		const typing = group("打字手感", "这一组要先打开「更好的页面」。");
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
	}
}
