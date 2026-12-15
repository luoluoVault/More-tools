// 段落菜单, after Craft and Notion: a menu of things to do with one paragraph (a run of non-blank
// lines). On a phone, long-press the left edge of the page beside a paragraph; long-pressing the
// text itself still selects words as usual. A thin bar in that edge shows which paragraph the
// cursor is in. The same menu is in the editor's menu and the command palette (and so can be put
// on the phone's toolbar above the keyboard).

import { App, FuzzySuggestModal, Menu, Notice, Platform, TFile } from "obsidian";
import type { Extension } from "@codemirror/state";
import { EditorSelection } from "@codemirror/state";
import { EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";
import { focusToggled, isFocusOn } from "./focus";

/** How far a paragraph is looked for in each direction; a longer one is cut there. */
const MOST_LINES = 400;
/** How long a press must last to open the menu. */
const HOLD_MS = 450;
/** A finger that moves further than this is scrolling, not pressing. */
const SLOP = 10;

type Range = { first: number; last: number; from: number; to: number };

const isBlank = (view: EditorView, n: number) => view.state.doc.line(n).text.trim() === "";

/** The paragraph around line n, or null when line n is blank. */
function paragraph(view: EditorView, n: number): Range | null {
	const doc = view.state.doc;
	if (n < 1 || n > doc.lines || isBlank(view, n)) return null;
	let first = n;
	let last = n;
	while (first > 1 && n - first < MOST_LINES && !isBlank(view, first - 1)) first--;
	while (last < doc.lines && last - n < MOST_LINES && !isBlank(view, last + 1)) last++;
	return { first, last, from: doc.line(first).from, to: doc.line(last).to };
}

/** The paragraph before (dir -1) or after (dir 1) this one, skipping blank lines. */
function neighbour(view: EditorView, p: Range, dir: -1 | 1): Range | null {
	const doc = view.state.doc;
	let n = dir < 0 ? p.first - 1 : p.last + 1;
	while (n >= 1 && n <= doc.lines && isBlank(view, n)) n += dir;
	return n >= 1 && n <= doc.lines ? paragraph(view, n) : null;
}

const TASK = /^(\s*)([-*+]|\d+[.)]) \[[ xX]\] /;
const LIST = /^(\s*)([-*+]|\d+[.)]) /;

/** Every line a to-do, or (when they already all are) back to plain lines. */
function toggleTodo(text: string): string {
	const lines = text.split("\n");
	if (lines.every((l) => TASK.test(l))) return lines.map((l) => l.replace(TASK, "$1")).join("\n");
	return lines
		.map((l) => {
			if (TASK.test(l)) return l;
			if (LIST.test(l)) return l.replace(LIST, "$1$2 [ ] ");
			const m = /^(\s*)(.*)$/.exec(l) as RegExpExecArray;
			return `${m[1]}- [ ] ${m[2]}`;
		})
		.join("\n");
}

/** The paragraph's text and the blank lines next to it, so removing it leaves one gap, not two. */
function removal(view: EditorView, p: Range): { from: number; to: number } {
	const next = neighbour(view, p, 1);
	if (next) return { from: p.from, to: next.from };
	const prev = neighbour(view, p, -1);
	if (prev) return { from: prev.to, to: p.to };
	return { from: p.from, to: p.to };
}

function swap(view: EditorView, p: Range, dir: -1 | 1) {
	const other = neighbour(view, p, dir);
	if (!other) return;
	const doc = view.state.doc;
	const [a, b] = dir < 0 ? [other, p] : [p, other];
	const gap = doc.sliceString(a.to, b.from);
	const at = doc.sliceString(a.from, a.to);
	const bt = doc.sliceString(b.from, b.to);
	const head = view.state.selection.main.head - p.from;
	// The moved paragraph keeps the cursor at the same place inside it.
	const start = dir < 0 ? a.from : a.from + bt.length + gap.length;
	view.dispatch({
		changes: { from: a.from, to: b.to, insert: bt + gap + at },
		selection: EditorSelection.cursor(start + Math.min(Math.max(0, head), (dir < 0 ? bt : at).length)),
		scrollIntoView: true,
		userEvent: "move.paragraph",
	});
}

class NotePicker extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private except: string | undefined,
		private done: (f: TFile) => void,
	) {
		super(app);
		this.setPlaceholder("移到哪篇笔记？");
	}
	getItems() {
		return this.app.vault
			.getMarkdownFiles()
			.filter((f) => f.path !== this.except)
			.sort((a, b) => b.stat.mtime - a.stat.mtime);
	}
	getItemText(f: TFile) {
		return f.path.replace(/\.md$/, "");
	}
	onChooseItem(f: TFile) {
		this.done(f);
	}
}

/** Opens the menu for the paragraph at line n, at a point on the screen. */
export function openParagraphMenu(app: App, view: EditorView, n: number, at: { x: number; y: number }) {
	const p = paragraph(view, n);
	if (!p) return;
	const text = () => view.state.doc.sliceString(p.from, p.to);
	const lines = text().split("\n");
	const done = lines.every((l) => TASK.test(l));
	const menu = new Menu();
	menu.addItem((i) =>
		i
			.setTitle(done ? "变回普通段落" : "变成待办")
			.setIcon(done ? "list" : "square-check")
			.onClick(() => view.dispatch({ changes: { from: p.from, to: p.to, insert: toggleTodo(text()) }, userEvent: "input.todo" })),
	);
	menu.addItem((i) =>
		i
			.setTitle("复制这一段")
			.setIcon("copy")
			.onClick(async () => {
				await navigator.clipboard.writeText(text());
				new Notice("已复制这一段");
			}),
	);
	menu.addItem((i) =>
		i
			.setTitle("移到别的笔记")
			.setIcon("file-input")
			.onClick(() => {
				const here = app.workspace.getActiveFile()?.path;
				new NotePicker(app, here, async (f) => {
					const t = text();
					// Added to the other note first, so nothing is lost if that fails.
					await app.vault.process(f, (data) => `${data.replace(/\s*$/, "")}${data.trim() ? "\n\n" : ""}${t}\n`);
					// The page may have changed while the list was open: find the paragraph again.
					const doc = view.state.doc;
					const still = p.to <= doc.length && doc.sliceString(p.from, p.to) === t;
					const now = still ? p.from : doc.toString().indexOf(t);
					const q = now >= 0 ? paragraph(view, doc.lineAt(now).number) : null;
					if (q) {
						const r = removal(view, q);
						view.dispatch({ changes: { from: r.from, to: r.to, insert: "" }, userEvent: "delete.paragraph" });
					}
					new Notice(`已移到「${f.basename}」`);
				}).open();
			}),
	);
	menu.addSeparator();
	if (neighbour(view, p, -1)) menu.addItem((i) => i.setTitle("上移").setIcon("arrow-up").onClick(() => swap(view, p, -1)));
	if (neighbour(view, p, 1)) menu.addItem((i) => i.setTitle("下移").setIcon("arrow-down").onClick(() => swap(view, p, 1)));
	menu.addItem((i) =>
		i
			.setTitle("选中这一段")
			.setIcon("text-select")
			.onClick(() => {
				view.focus();
				view.dispatch({ selection: EditorSelection.range(p.from, p.to) });
			}),
	);
	menu.addSeparator();
	menu.addItem((i) => {
		i.setTitle("删除这一段")
			.setIcon("trash-2")
			.onClick(() => {
				const r = removal(view, p);
				view.dispatch({ changes: { from: r.from, to: r.to, insert: "" }, userEvent: "delete.paragraph" });
				new Notice("已删除这一段，撤销可以找回");
			});
		(i as unknown as { setWarning?: (w: boolean) => void }).setWarning?.(true);
	});
	menu.showAtPosition(at);
}

/** The editor part: the bar beside the current paragraph, and the long-press on the page edge. */
export function paragraphMenu(app: App): Extension {
	return ViewPlugin.fromClass(
		class {
			private bar: HTMLElement;
			private queued = false;
			private timer = 0;
			private start: { x: number; y: number } | null = null;
			private swallowUntil = 0;

			constructor(private view: EditorView) {
				this.bar = document.createElement("div");
				this.bar.className = "mt-para-bar";
				view.scrollDOM.appendChild(this.bar);
				view.scrollDOM.addEventListener("touchstart", this.onStart, { passive: true });
				view.scrollDOM.addEventListener("touchmove", this.onMove, { passive: true });
				view.scrollDOM.addEventListener("touchend", this.cancel);
				view.scrollDOM.addEventListener("touchcancel", this.cancel);
				view.scrollDOM.addEventListener("contextmenu", this.onContext, true);
				this.queue();
			}

			update(u: ViewUpdate) {
				const toggled = u.transactions.some((t) => t.effects.some((e) => e.is(focusToggled)));
				if (toggled || u.selectionSet || u.docChanged || u.focusChanged || u.geometryChanged || u.viewportChanged) this.queue();
			}

			destroy() {
				this.cancel();
				this.bar.remove();
				const s = this.view.scrollDOM;
				s.removeEventListener("touchstart", this.onStart);
				s.removeEventListener("touchmove", this.onMove);
				s.removeEventListener("touchend", this.cancel);
				s.removeEventListener("touchcancel", this.cancel);
				s.removeEventListener("contextmenu", this.onContext, true);
			}

			private queue() {
				// The bar is drawn on phones only, and is hidden in focus mode: measure nothing then.
				if (this.queued || !Platform.isMobile) return;
				if (isFocusOn()) {
					this.bar.removeClass("is-shown");
					return;
				}
				this.queued = true;
				this.view.requestMeasure({ read: (v) => this.read(v), write: (m) => this.write(m) });
			}

			private read(view: EditorView) {
				this.queued = false;
				const sel = view.state.selection.main;
				if (!Platform.isMobile || !view.hasFocus || !sel.empty) return null;
				const p = paragraph(view, view.state.doc.lineAt(sel.head).number);
				if (!p) return null;
				const a = view.coordsAtPos(p.from, 1);
				const b = view.coordsAtPos(p.to, -1);
				if (!a || !b) return null;
				const s = view.scrollDOM;
				const box = s.getBoundingClientRect();
				const left = view.contentDOM.getBoundingClientRect().left - box.left;
				return {
					x: Math.max(3, left / 2 - 1.5) + s.scrollLeft,
					y: a.top - box.top + s.scrollTop,
					h: b.bottom - a.top,
				};
			}

			private write(m: { x: number; y: number; h: number } | null) {
				const bar = this.bar;
				bar.toggleClass("is-shown", !!m);
				if (!m) return;
				bar.style.transform = `translate(${Math.round(m.x)}px, ${Math.round(m.y)}px)`;
				bar.style.height = `${Math.max(8, Math.round(m.h))}px`;
			}

			/** A press that starts in the page's left edge, beside the text. */
			private onStart = (e: TouchEvent) => {
				this.cancel();
				if (e.touches.length !== 1) return;
				const t = e.touches[0];
				const left = this.view.contentDOM.getBoundingClientRect().left;
				if (t.clientX > left + 2) return;
				this.start = { x: t.clientX, y: t.clientY };
				this.timer = window.setTimeout(() => this.fire(), HOLD_MS);
			};

			private onMove = (e: TouchEvent) => {
				const t = e.touches[0];
				if (this.start && t && Math.hypot(t.clientX - this.start.x, t.clientY - this.start.y) > SLOP) this.cancel();
			};

			private cancel = () => {
				window.clearTimeout(this.timer);
				this.timer = 0;
				this.start = null;
			};

			/** The browser's own long-press (word selection, its menu) is held back for this press. */
			private onContext = (e: Event) => {
				if (Date.now() < this.swallowUntil) e.preventDefault();
			};

			private fire() {
				const at = this.start;
				this.cancel();
				if (!at) return;
				const view = this.view;
				const x = view.contentDOM.getBoundingClientRect().left + 4;
				const pos = view.posAtCoords({ x, y: at.y }, false);
				const n = view.state.doc.lineAt(pos).number;
				if (!paragraph(view, n)) return;
				this.swallowUntil = Date.now() + 1000;
				// A selection the browser started under the finger is let go again.
				const sel = view.state.selection.main;
				if (!sel.empty) view.dispatch({ selection: EditorSelection.cursor(sel.head) });
				if (Platform.isAndroidApp) {
					try {
						navigator.vibrate?.(10);
					} catch {
						// Not allowed on this phone; the menu opens all the same.
					}
				}
				openParagraphMenu(app, view, n, { x: at.x + 12, y: at.y });
			}
		},
	);
}
