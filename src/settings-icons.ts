// Obsidian's own settings list on a phone, made easier to use with ideas from several systems:
// - iPhone Settings: each item's icon on a small rounded square of its own colour, quiet group titles;
// - Android and HyperOS: a 常用 group at the top with the pages you open most;
// - OriginOS: rows that sink a little under your finger;
// - Android: a light tick of vibration when you tap a row, where the phone allows it.
// The colours, the group and the tick are set here; how they look is in styles.css, which only
// applies on phones and tablets with 更好的页面 on (body.bounce-on.is-mobile).

import { Platform } from "obsidian";
import type { App } from "obsidian";

const BLUE = "#007AFF";
const GREEN = "#34C759";
const ORANGE = "#FF9500";
const RED = "#FF3B30";
const PURPLE = "#AF52DE";
const PINK = "#FF2D55";
const INDIGO = "#5856D6";
const TEAL = "#5AC8FA";
const YELLOW = "#FFCC00";
const GREY = "#8E8E93";
const MINT = "#00C7BE";
const BROWN = "#A2845E";

/** Colours for Obsidian's own pages and core plugins, by their id. */
const COLORS: Record<string, string> = {
	// 选项
	about: GREY,
	account: GREY,
	appearance: PINK,
	interface: BLUE,
	editor: ORANGE,
	file: TEAL,
	"files-and-links": TEAL,
	hotkeys: GREY,
	keychain: YELLOW,
	plugins: GREEN,
	"core-plugins": GREEN,
	"community-plugins": PURPLE,
	"third-party-plugins": PURPLE,
	// 核心插件
	canvas: ORANGE,
	bases: INDIGO,
	backlink: TEAL,
	"outgoing-link": TEAL,
	bookmarks: BLUE,
	"daily-notes": RED,
	"file-explorer": BLUE,
	"file-recovery": GREEN,
	"note-composer": INDIGO,
	"page-preview": TEAL,
	properties: BROWN,
	publish: PURPLE,
	sync: MINT,
	templates: ORANGE,
	graph: PURPLE,
	switcher: GREY,
	"command-palette": GREY,
	"global-search": GREY,
	"word-count": BROWN,
	slides: ORANGE,
	"zk-prefixer": YELLOW,
	"unique-note": YELLOW,
	"audio-recorder": RED,
	"random-note": PINK,
	outline: INDIGO,
	"slash-command": GREY,
	"tag-pane": GREEN,
	webviewer: BLUE,
	footnotes: BROWN,
	"markdown-importer": GREY,
	workspaces: INDIGO,
	"more-tools": BLUE,
};

/** Any other plugin gets a colour from its id, so it keeps the same one every time. */
const SPARE = [BLUE, GREEN, ORANGE, RED, PURPLE, PINK, INDIGO, TEAL, MINT, BROWN];

function colorOf(id: string): string {
	if (COLORS[id]) return COLORS[id];
	let h = 0;
	for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
	return SPARE[h % SPARE.length];
}

type Tab = { id?: string; name?: string; navEl?: HTMLElement };
type SettingModal = {
	open: () => void;
	openTab?: (tab: Tab) => void;
	openTabById?: (id: string) => void;
	settingTabs?: Tab[];
	pluginTabs?: Tab[];
};

/** Where the counts of opened pages are kept. */
export interface UseStore {
	use(): Record<string, number>;
	save(): void;
}

/** At most this many pages in 常用, each opened at least twice. */
const RECENT = 4;
const RECENT_MIN = 2;

const MARK = "mt-tab-ico";

/** The element that holds a list item's icon, or none where Obsidian draws no icon. */
function iconBox(nav: HTMLElement): HTMLElement | null {
	const box = nav.querySelector<HTMLElement>(".vertical-tab-nav-item-icon");
	if (box) return box;
	const svg = nav.querySelector("svg:not(.vertical-tab-nav-item-chevron svg)");
	const parent = svg?.parentElement;
	if (!svg || !parent || parent.matches(".vertical-tab-nav-item-chevron")) return null;
	if (parent !== nav) return parent;
	// The icon sits straight in the item: give it a box of its own.
	const wrap = document.createElement("span");
	wrap.dataset.mtWrap = "";
	nav.insertBefore(wrap, svg);
	wrap.appendChild(svg);
	return wrap;
}

function colour(setting: SettingModal) {
	const tabs = [...(setting.settingTabs ?? []), ...(setting.pluginTabs ?? [])];
	for (const tab of tabs) {
		const nav = tab.navEl;
		if (!nav || !tab.id) continue;
		const box = iconBox(nav);
		if (!box) continue;
		box.addClass(MARK);
		box.style.setProperty("--mt-ico", colorOf(tab.id));
	}
}

/** The 常用 group: a copy of the most opened pages, put first in the list. */
function recentGroup(setting: SettingModal, store: UseStore) {
	document.querySelectorAll(".mt-recent-group").forEach((el) => el.remove());
	if (!Platform.isMobile || !document.body.hasClass("bounce-on")) return;
	const tabs = [...(setting.settingTabs ?? []), ...(setting.pluginTabs ?? [])].filter((t) => t.id && t.navEl);
	const use = store.use();
	const top = tabs
		.filter((t) => (use[t.id as string] ?? 0) >= RECENT_MIN)
		.sort((a, b) => (use[b.id as string] ?? 0) - (use[a.id as string] ?? 0))
		.slice(0, RECENT);
	if (top.length < 2) return;
	const first = tabs[0].navEl?.closest(".vertical-tab-header-group");
	const list = first?.parentElement;
	if (!first || !list) return;
	const group = document.createElement("div");
	group.className = "vertical-tab-header-group mt-recent-group";
	group.createDiv({ cls: "vertical-tab-header-group-title", text: "常用" });
	const items = group.createDiv("vertical-tab-header-group-items");
	for (const tab of top) {
		const copy = (tab.navEl as HTMLElement).cloneNode(true) as HTMLElement;
		copy.removeClass("is-active");
		copy.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			tick();
			if (setting.openTabById) setting.openTabById(tab.id as string);
			else setting.openTab?.(tab);
		});
		items.appendChild(copy);
	}
	list.insertBefore(group, first);
}

/** A very short vibration, like the tick Android gives under a finger. */
function tick() {
	if (!Platform.isAndroidApp) return;
	try {
		navigator.vibrate?.(8);
	} catch {
		// Some phones do not allow it; the tap works the same.
	}
}

/**
 * Colours the list and builds the 常用 group each time the settings open (plugins can add pages
 * at any time), and counts the pages opened. Returns a function that puts everything back.
 */
export function colourSettingsList(app: App, store: UseStore): () => void {
	const setting = (app as unknown as { setting?: SettingModal }).setting;
	if (!setting || typeof setting.open !== "function") return () => {};
	const ownOpen = Object.prototype.hasOwnProperty.call(setting, "open");
	const open = setting.open;
	setting.open = function (this: SettingModal) {
		open.call(this);
		try {
			colour(this);
			recentGroup(this, store);
		} catch (e) {
			console.error("More Tools: could not set up the settings list", e);
		}
	};

	const ownOpenTab = Object.prototype.hasOwnProperty.call(setting, "openTab");
	const openTab = setting.openTab;
	if (typeof openTab === "function") {
		setting.openTab = function (this: SettingModal, tab: Tab) {
			openTab.call(this, tab);
			const id = tab?.id;
			if (!id) return;
			const use = store.use();
			use[id] = (use[id] ?? 0) + 1;
			store.save();
		};
	}

	// Taps on Obsidian's own rows get the same tick as the 常用 rows.
	const onTap = (e: Event) => {
		const t = e.target instanceof Element ? e.target : null;
		if (t?.closest(".vertical-tab-nav-item") && !t.closest(".mt-recent-group")) tick();
	};
	document.addEventListener("click", onTap, true);

	return () => {
		if (ownOpen) setting.open = open;
		else delete (setting as Partial<SettingModal>).open;
		if (typeof openTab === "function") {
			if (ownOpenTab) setting.openTab = openTab;
			else delete setting.openTab;
		}
		document.removeEventListener("click", onTap, true);
		document.querySelectorAll(".mt-recent-group").forEach((el) => el.remove());
		document.querySelectorAll<HTMLElement>("[data-mt-wrap]").forEach((el) => el.replaceWith(...Array.from(el.childNodes)));
		document.querySelectorAll<HTMLElement>(`.${MARK}`).forEach((el) => {
			el.removeClass(MARK);
			el.style.removeProperty("--mt-ico");
		});
	};
}
