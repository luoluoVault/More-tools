// Obsidian's own settings list, coloured like iPhone Settings: each item's icon sits on a small
// rounded square of its own colour. Only the colour is chosen here; the square itself is drawn by
// styles.css, and only on phones and tablets with 更好的页面 on (body.bounce-on.is-mobile).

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

type Tab = { id?: string; navEl?: HTMLElement };
type SettingModal = { open: () => void; settingTabs?: Tab[]; pluginTabs?: Tab[] };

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

/**
 * Colours the list each time the settings open (plugins can add pages at any time).
 * Returns a function that puts everything back.
 */
export function colourSettingsList(app: App): () => void {
	const setting = (app as unknown as { setting?: SettingModal }).setting;
	if (!setting || typeof setting.open !== "function") return () => {};
	const own = Object.prototype.hasOwnProperty.call(setting, "open");
	const open = setting.open;
	setting.open = function (this: SettingModal) {
		open.call(this);
		try {
			colour(this);
		} catch (e) {
			console.error("More Tools: could not colour the settings list", e);
		}
	};
	return () => {
		if (own) setting.open = open;
		else delete (setting as Partial<SettingModal>).open;
		document.querySelectorAll<HTMLElement>("[data-mt-wrap]").forEach((el) => el.replaceWith(...Array.from(el.childNodes)));
		document.querySelectorAll<HTMLElement>(`.${MARK}`).forEach((el) => {
			el.removeClass(MARK);
			el.style.removeProperty("--mt-ico");
		});
	};
}
