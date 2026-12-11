// Folding inside the normal editor (live preview): read and edit in the same place.
// Sentences the AI did not pick are hidden; putting the cursor in a paragraph opens it.

import { Extension, Range, StateEffect, StateField, EditorState } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, Panel, PluginValue, ViewPlugin, ViewUpdate, showPanel } from "@codemirror/view";
import { editorInfoField } from "obsidian";
import { Block, Unit, docOffset, docRanges, parseBlocks, sentenceStarts } from "./blocks";
import { Pick as SentencePick, pickSentences } from "./ai";
import { chatWithRequestUrl } from "./request";

export type Level = 1 | 2 | 3;
const LEVELS = ["原文", "关键句", "骨架"];

/** What the editor needs from the plugin. */
export interface FoldHost {
	cache: Map<string, SentencePick>;
	settings: { apiKey: string; baseUrl: string; model: string; lastLevel: Level };
	addPicks(picks: Map<string, SentencePick>): void;
	/** These picks are still in use: keep them when old ones are cleared out. */
	touchPicks(hashes: string[]): void;
	openSettings(): void;
	/** The level a note was last left folded at, or null if it was not folded. */
	foldedLevel(path: string): Level | null;
	rememberFold(path: string, level: Level | null): void;
}

interface Status {
	text: string;
	action?: { label: string; run: () => void };
}

interface FoldState {
	on: boolean;
	level: Level;
	quiz: boolean;
	loading: boolean;
	status: Status | null;
	blocks: Block[];
	/** No API key: the AI cannot be asked, so nothing is shown as waiting for it. */
	noKey: boolean;
	deco: DecorationSet;
	hidden: DecorationSet;
	/** Typed into since `blocks` was made: the folds are only shifted along until typing pauses. */
	stale: boolean;
}

export const setFold = StateEffect.define<Partial<Pick<FoldState, "on" | "level" | "quiz">>>();
const setLoading = StateEffect.define<{ loading: boolean; status: Status | null; noKey?: boolean }>();
const picksChanged = StateEffect.define<null>();
/** Typing has paused: split the note into blocks again. */
const reparse = StateEffect.define<null>();
/** How long typing must pause before the note is split again. */
const REPARSE_MS = 300;

const hideInline = Decoration.replace({});
const hideBlock = Decoration.replace({ block: true });
const faint = Decoration.mark({ class: "mt-faint" });
const pending = Decoration.mark({ class: "mt-pending" });

export interface Fold {
	extension: Extension;
	/** Turns folding on (at the last used level) or off. */
	toggle(view: EditorView): void;
	/** Folds to a level, turning folding on if needed. */
	setLevel(view: EditorView, level: Level): void;
}

export function createFold(host: FoldHost): Fold {
	const pickFor = (u: Unit): SentencePick | null => host.cache.get(u.hash) ?? null;

	// A list item that opens with a bold label ("**戳情绪**：…"): at 骨架 only the label is left.
	const leadOf = (u: Unit) => /^(\*\*[^*\n]+\*\*|__[^_\n]+__)\s*[：:]/.exec(u.text)?.[1].length ?? 0;

	const computeDeco = (state: EditorState, fs: FoldState): { deco: DecorationSet; hidden: DecorationSet } => {
		if (!fs.on || fs.level === 1) return { deco: Decoration.none, hidden: Decoration.none };
		const doc = state.doc;
		const head = state.selection.main.head;
		const skeleton = fs.level === 3;
		const marks: Range<Decoration>[] = [];
		const hides: Range<Decoration>[] = [];
		const inUnit = (u: Unit) => {
			const r = docRanges(u, 0, u.text.length);
			return r.length > 0 && head >= r[0][0] && head <= r[r.length - 1][1];
		};
		// At 骨架 a paragraph or list item off the article's main line goes as a whole (the cursor
		// is often just left at the top of the note, so being in one does not keep it).
		const offLine = (u: Unit) => {
			const pick = pickFor(u);
			return skeleton && !!pick && !pick.spine;
		};

		// Whole lines to hide, as runs (including the blank lines after a block).
		const lineRuns: [number, number][] = [];
		const addRun = (a: number, b: number) => {
			const prev = lineRuns[lineRuns.length - 1];
			if (prev && prev[1] + 1 >= a) prev[1] = Math.max(prev[1], b);
			else lineRuns.push([a, b]);
		};
		const shown: Unit[] = [];
		fs.blocks.forEach((b, idx) => {
			const last = (fs.blocks[idx + 1]?.start ?? doc.lines) - 1;
			if (b.kind === "other") addRun(b.start, last);
			else if (b.kind === "para") {
				if (offLine(b.unit)) addRun(b.start, last);
				else shown.push(b.unit);
			} else if (b.kind === "list") {
				const gone = b.items.map((it) => offLine(it.unit));
				if (gone.every(Boolean)) {
					addRun(b.start, last);
					return;
				}
				b.items.forEach((it, k) => {
					const ps = it.unit.pieces;
					if (!gone[k]) shown.push(it.unit);
					else if (ps.length > 0) addRun(doc.lineAt(ps[0].from).number - 1, doc.lineAt(ps[ps.length - 1].from).number - 1);
				});
			}
		});
		for (const [a, b] of lineRuns) {
			const from = doc.line(a + 1).from;
			const to = doc.line(Math.min(b + 1, doc.lines)).to;
			if (to > from) hides.push(hideBlock.range(from, to));
		}

		// Inside what is left: the picked sentences.
		for (const u of shown) {
			if (u.pieces.length === 0) continue;
			const pick = pickFor(u);
			const all = docRanges(u, 0, u.text.length);
			if (!pick) {
				// Waiting for the AI. Without a key nothing is coming: the text stays as it is.
				if (!fs.noKey) for (const [a, c] of all) marks.push(pending.range(a, c));
				continue;
			}
			const active = inUnit(u);
			if (skeleton && fs.quiz && !active) continue;
			const lead = skeleton && u.list ? leadOf(u) : 0;
			// Pieces of the unit's text to keep, as [start, end) offsets.
			const starts = sentenceStarts(u);
			const keep: [number, number][] = lead
				? [[0, lead]]
				: (skeleton ? [pick.core] : pick.key).map((k) => [starts[k], starts[k + 1]] as [number, number]);
			const gaps: [number, number][] = [];
			let at = 0;
			for (const [a, b] of keep) {
				if (a > at) gaps.push([at, a]);
				at = Math.max(at, b);
			}
			if (at < u.text.length) gaps.push([at, u.text.length]);
			for (const [a, b] of gaps) {
				if (active) {
					// The paragraph being read or edited opens up; what was not picked is faint.
					for (const [x, y] of docRanges(u, a, b)) marks.push(faint.range(x, y));
				} else {
					const from = docOffset(u, a, false);
					const to = docOffset(u, b, true);
					if (to > from) hides.push(hideInline.range(from, to));
				}
			}
		}
		return { deco: Decoration.set([...marks, ...hides], true), hidden: Decoration.set(hides, true) };
	};

	const field = StateField.define<FoldState>({
		create: () => ({
			on: false,
			level: host.settings.lastLevel,
			quiz: false,
			loading: false,
			status: null,
			blocks: [],
			noKey: false,
			deco: Decoration.none,
			hidden: Decoration.none,
			stale: false,
		}),
		update(v, tr) {
			let next = v;
			let redo = false;
			for (const e of tr.effects) {
				if (e.is(setFold)) {
					next = { ...next, ...e.value };
					if (!next.on) next.status = null;
					redo = true;
				} else if (e.is(setLoading)) {
					if (e.value.noKey !== undefined && e.value.noKey !== next.noKey) redo = true;
					next = { ...next, ...e.value };
				} else if (e.is(picksChanged) || e.is(reparse)) {
					redo = true;
				}
			}
			if (!next.on) {
				return next === v ? v : { ...next, blocks: [], deco: Decoration.none, hidden: Decoration.none, stale: false };
			}
			// Typing: splitting the whole note again on every key made typing lag in long notes.
			// The folds are only shifted along with the text; the note is split again once typing
			// pauses (the editor plugin below asks for that), or at once when anything else happens.
			const typing = tr.docChanged && (tr.isUserEvent("input") || tr.isUserEvent("delete"));
			if (typing && !redo) {
				return { ...next, stale: true, deco: next.deco.map(tr.changes), hidden: next.hidden.map(tr.changes) };
			}
			if (tr.docChanged || (redo && v.blocks.length === 0 && !v.on) || (next.stale && (redo || tr.selection))) {
				const blocks = parseBlocks(tr.state.doc.toString());
				next = { ...next, blocks, stale: false };
				redo = true;
			}
			if (tr.selection) redo = true;
			if (!redo) return next;
			if (next === v) next = { ...v };
			Object.assign(next, computeDeco(tr.state, next));
			return next;
		},
		provide: (f) => [
			EditorView.decorations.from(f, (v) => v.deco),
			EditorView.atomicRanges.of((view) => view.state.field(f).hidden),
			showPanel.from(f, (v) => (v.on ? makePanel : null)),
		],
	});

	// ---------- level changes that keep your place ----------

	const pinned = new WeakMap<EditorView, number>();
	const ownScrollUntil = new WeakMap<EditorView, number>();

	const topPos = (view: EditorView) => {
		const rect = view.scrollDOM.getBoundingClientRect();
		return view.lineBlockAtHeight(rect.top + 8 - view.documentTop).from;
	};

	const changeLevel = (view: EditorView, level: Level) => {
		const fs = view.state.field(field);
		if (fs.on && level === fs.level) return;
		const anchor = Math.min(pinned.get(view) ?? topPos(view), view.state.doc.length);
		view.dispatch({
			effects: [setFold.of({ on: true, level }), EditorView.scrollIntoView(anchor, { y: "start" })],
		});
		pinned.set(view, anchor);
		ownScrollUntil.set(view, Date.now() + 250);
	};

	// ---------- the level bar ----------

	function makePanel(view: EditorView): Panel {
		const dom = createDiv({ cls: "mt-panel" });
		const bar = dom.createDiv({ cls: "mt-bar" });
		const seg = bar.createDiv({ cls: "mt-seg" });
		// The white pill behind the current level slides from one level to the next.
		const thumb = seg.createDiv({ cls: "mt-seg-thumb" });
		const segEls = LEVELS.map((name, i) => {
			const el = seg.createEl("button", { text: name, cls: "mt-seg-btn" });
			el.addEventListener("click", () => changeLevel(view, (i + 1) as Level));
			return el;
		});
		const quizEl = bar.createEl("button", { text: "自测", cls: "mt-quiz-btn" });
		quizEl.addEventListener("click", () => view.dispatch({ effects: setFold.of({ quiz: !view.state.field(field).quiz }) }));
		const progress = bar.createDiv({ cls: "mt-progress" });
		const status = dom.createDiv({ cls: "mt-status" });
		// Taps on the bar must not move the cursor or open the phone keyboard.
		dom.addEventListener("mousedown", (e) => e.preventDefault());

		let shownStatus: Status | null | undefined;
		let thumbLevel = 0;
		const placeThumb = (level: number, animate: boolean) => {
			const el = segEls[level - 1];
			if (!el || !el.offsetWidth) return;
			thumb.toggleClass("is-moving", animate);
			thumb.style.width = `${el.offsetWidth}px`;
			thumb.style.transform = `translateX(${el.offsetLeft - 2}px)`;
			thumbLevel = level;
		};
		const render = () => {
			const fs = view.state.field(field);
			segEls.forEach((el, i) => {
				el.toggleClass("is-active", i + 1 === fs.level);
			});
			// 自测 comes and goes at 骨架; the level buttons slide aside for it instead of jumping.
			const showQuiz = fs.level === 3;
			if (showQuiz !== (quizEl.style.display !== "none")) {
				const x0 = seg.getBoundingClientRect().left;
				quizEl.toggle(showQuiz);
				const dx = x0 - seg.getBoundingClientRect().left;
				if (dx && !reduceMotion()) seg.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: 420, easing: SPRING });
				if (showQuiz && !reduceMotion())
					quizEl.animate([{ opacity: 0, transform: "scale(.8)" }, { opacity: 1, transform: "none" }], { duration: 360, easing: SPRING });
			}
			quizEl.toggleClass("is-active", fs.quiz);
			if (fs.level !== thumbLevel) placeThumb(fs.level, thumbLevel !== 0 && !reduceMotion());
			progress.toggleClass("is-active", fs.loading);
			if (fs.status !== shownStatus) {
				shownStatus = fs.status;
				status.empty();
				if (fs.status) {
					status.createSpan({ text: fs.status.text });
					const act = fs.status.action;
					if (act) status.createEl("a", { text: act.label, cls: "mt-status-action" }).addEventListener("click", act.run);
				}
			}
		};
		render();
		// On phones the view's top bar can float over the editor (Obsidian's newer phone layout): the
		// editor then starts at the very top of the screen, under the status bar and the bar's buttons.
		// The level bar is then laid over the text just below the floating bar, and the text gets that
		// much more room at the top, so nothing is hidden behind it at the start of the note.
		let shownInset = -1;
		let wrapEl: HTMLElement | null = null;
		const fit = () => {
			const wrap = dom.parentElement;
			wrapEl = wrap;
			const header = view.dom.closest(".workspace-leaf-content")?.querySelector<HTMLElement>(".view-header");
			let inset = 0;
			if (wrap && header && header.offsetParent) {
				const hr = header.getBoundingClientRect();
				const et = view.dom.getBoundingClientRect().top;
				if (hr.height > 0 && hr.bottom > et + 1) inset = Math.round(hr.bottom - et);
			}
			const scroller = view.scrollDOM;
			if (!inset) {
				if (shownInset > 0) {
					view.dom.removeClass("mt-float");
					if (wrap) wrap.style.removeProperty("top");
					scroller.style.removeProperty("padding-top");
				}
				shownInset = 0;
				return;
			}
			if (inset !== shownInset) {
				view.dom.addClass("mt-float");
				wrap!.style.top = `${inset}px`;
				shownInset = inset;
			}
			scroller.style.removeProperty("padding-top");
			const pad = parseFloat(getComputedStyle(scroller).paddingTop) || 0;
			const want = Math.round(pad + dom.offsetHeight);
			scroller.style.setProperty("padding-top", `${want}px`, "important");
		};
		const ro = new ResizeObserver(() => fit());
		ro.observe(dom);
		return {
			dom,
			top: true,
			update: (u: ViewUpdate) => { render(); if (u.geometryChanged) fit(); },
			destroy() {
				ro.disconnect();
				view.dom.removeClass("mt-float");
				wrapEl?.style.removeProperty("top");
				view.scrollDOM.style.removeProperty("padding-top");
			},
			mount() {
				fit();
				placeThumb(view.state.field(field).level, false);
				// The bar slides down into place rather than appearing.
				if (!reduceMotion())
					dom.animate([{ transform: "translateY(-100%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 380, easing: SMOOTH });
			},
		};
	}

	// ---------- per-note state, fetching picks, gestures ----------

	class FoldPlugin implements PluginValue {
		private path: string | null = null;
		private timer = 0;
		private parseTimer = 0;
		private inflight = false;
		/** Asked for while the AI was still answering: ask again once it is done. */
		private again = false;
		private wheelAcc = 0;
		private wheelLast = 0;
		private pinchBase = 0;

		constructor(private view: EditorView) {
			view.scrollDOM.addEventListener("scroll", this.onScroll);
			view.scrollDOM.addEventListener("wheel", this.onWheel, { passive: false });
			view.dom.addEventListener("touchstart", this.onTouchStart);
			view.dom.addEventListener("touchmove", this.onTouchMove, { passive: false });
			this.syncFile();
		}

		update(u: ViewUpdate) {
			const before = u.startState.field(field);
			const fs = u.state.field(field);
			// Text was hidden or shown (a level, a paragraph opened by the cursor, the AI's picks,
			// 自测): the lines glide to their new place. Typing is left alone, and so is the catching up
			// after a pause in typing.
			const caughtUp = u.transactions.some((t) => t.effects.some((e) => e.is(reparse)));
			if (!u.docChanged && !caughtUp && (before.on !== fs.on || !sameRanges(before.hidden, fs.hidden))) glideFrom(this.view);
			// Typed into: split the note again once typing has paused for a moment.
			if (u.docChanged && fs.stale) {
				window.clearTimeout(this.parseTimer);
				this.parseTimer = window.setTimeout(() => {
					if (this.view.state.field(field).stale) this.view.dispatch({ effects: reparse.of(null) });
				}, REPARSE_MS);
			}
			this.syncFile();
			if (u.docChanged) pinned.delete(this.view);
			if (this.path && (before.on !== fs.on || before.level !== fs.level)) {
				host.rememberFold(this.path, fs.on ? fs.level : null);
				if (fs.on) host.settings.lastLevel = fs.level;
			}
			if (fs.on && (!before.on || u.docChanged || u.transactions.some((t) => t.effects.some((e) => e.is(picksChanged))))) {
				this.schedule(u.docChanged && before.on ? 3000 : 300);
			}
		}

		destroy() {
			window.clearTimeout(this.timer);
			window.clearTimeout(this.parseTimer);
			this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
			this.view.scrollDOM.removeEventListener("wheel", this.onWheel);
			this.view.dom.removeEventListener("touchstart", this.onTouchStart);
			this.view.dom.removeEventListener("touchmove", this.onTouchMove);
		}

		/** When the editor shows another note, fold it as that note was left. */
		private syncFile() {
			const path = this.view.state.field(editorInfoField, false)?.file?.path ?? null;
			if (path === this.path) return;
			this.path = path;
			const level = path ? host.foldedLevel(path) : null;
			const fs = this.view.state.field(field);
			if (fs.on !== (level !== null) || (level !== null && fs.level !== level)) {
				queueMicrotask(() => this.view.dispatch({ effects: setFold.of(level ? { on: true, level } : { on: false }) }));
			}
		}

		private schedule(delay: number) {
			window.clearTimeout(this.timer);
			this.timer = window.setTimeout(() => this.fetch(), delay);
		}

		private async fetch() {
			const view = this.view;
			const fs = view.state.field(field);
			if (!fs.on) return;
			// A paragraph edited while the AI is still answering would otherwise wait (grey) for good.
			if (this.inflight) {
				this.again = true;
				return;
			}
			// The blocks are behind the text until typing pauses: ask once they have caught up.
			if (fs.stale) {
				this.schedule(REPARSE_MS + 100);
				return;
			}
			const todo = new Map<string, Unit>();
			const used: string[] = [];
			for (const b of fs.blocks) {
				const units = b.kind === "para" ? [b.unit] : b.kind === "list" ? b.items.map((it) => it.unit) : [];
				for (const u of units) {
					if (host.cache.has(u.hash)) used.push(u.hash);
					else todo.set(u.hash, u);
				}
			}
			host.touchPicks(used);
			if (todo.size === 0) {
				if (fs.status || fs.noKey) view.dispatch({ effects: setLoading.of({ loading: false, status: null, noKey: false }) });
				return;
			}
			const { apiKey, baseUrl, model } = host.settings;
			if (!apiKey) {
				view.dispatch({
					effects: setLoading.of({
						loading: false,
						noKey: true,
						status: { text: "还没填 DeepSeek 密钥，现在显示的是原文", action: { label: "去设置", run: () => host.openSettings() } },
					}),
				});
				return;
			}
			this.inflight = true;
			view.dispatch({ effects: setLoading.of({ loading: true, status: null, noKey: false }) });
			const title = view.state.field(editorInfoField, false)?.file?.basename ?? "";
			const { missing, error } = await pickSentences(chatWithRequestUrl, { apiKey, baseUrl, model }, title, [...todo.values()], (picks) => {
				host.addPicks(picks);
				view.dispatch({ effects: picksChanged.of(null) });
			});
			this.inflight = false;
			if (this.again) {
				this.again = false;
				this.schedule(300);
			}
			const status: Status | null =
				missing > 0
					? { text: `有 ${missing} 段 AI 没挑出来${error ? `：${error}` : ""}`, action: { label: "重试", run: () => this.fetch() } }
					: null;
			view.dispatch({ effects: setLoading.of({ loading: false, status }) });
		}

		private onScroll = () => {
			if (Date.now() > (ownScrollUntil.get(this.view) ?? 0)) pinned.delete(this.view);
		};

		// Ctrl/⌘ + scroll and a two-finger pinch fold and unfold, like zooming a map.
		private onWheel = (e: WheelEvent) => {
			if (!(e.ctrlKey || e.metaKey) || !this.view.state.field(field).on) return;
			e.preventDefault();
			this.wheelAcc += e.deltaY;
			const now = Date.now();
			if (Math.abs(this.wheelAcc) < 60 || now - this.wheelLast < 250) return;
			this.step(this.wheelAcc > 0 ? 1 : -1);
			this.wheelAcc = 0;
			this.wheelLast = now;
		};

		private onTouchStart = (e: TouchEvent) => {
			this.pinchBase = e.touches.length === 2 ? dist(e.touches) : 0;
		};

		private onTouchMove = (e: TouchEvent) => {
			if (e.touches.length !== 2 || this.pinchBase === 0 || !this.view.state.field(field).on) return;
			e.preventDefault();
			const ratio = dist(e.touches) / this.pinchBase;
			if (ratio < 0.75 || ratio > 1.35) {
				this.step(ratio < 1 ? 1 : -1);
				this.pinchBase = dist(e.touches);
			}
		};

		private step(dir: 1 | -1) {
			const fs = this.view.state.field(field);
			let next = fs.level + dir;
			if (next >= 1 && next <= 3) changeLevel(this.view, next as Level);
		}
	}

	return {
		extension: [field, ViewPlugin.fromClass(FoldPlugin)],
		toggle(view) {
			const fs = view.state.field(field, false);
			if (!fs) return;
			if (fs.on) {
				view.dispatch({ effects: setFold.of({ on: false }) });
				return;
			}
			view.dispatch({ effects: setFold.of({ on: true }) });
			view.dispatch({ effects: setFold.of({ on: false }) });
			changeLevel(view, host.settings.lastLevel);
		},
		setLevel: changeLevel,
	};
}

// ---------- lines glide to their new place when the level changes ----------

/** Apple's spring (0.45s, bounce 0.2) as a curve; the same one the phone menus use. */
const SPRING =
	"linear(0, 0.0193, 0.0686, 0.1377, 0.2184, 0.3046, 0.3917, 0.4762, 0.5559, 0.6291, 0.6951, 0.7536, 0.8045, 0.8481, 0.8850, 0.9156, 0.9406, 0.9608, 0.9767, 0.9889, 0.9981, 1.0048, 1.0095, 1.0124, 1.0141, 1.0149, 1.0148, 1.0143, 1.0134, 1.0122, 1.0110, 1.0097, 1.0084, 1.0072, 1.0060, 1.0050, 1.0041, 1.0032, 1.0025, 1.0020, 1)";

/** The settling curve of the phone menus' contents: no overshoot, for things that grow. */
const SMOOTH =
	"linear(0, 0.0207, 0.0713, 0.1392, 0.2158, 0.2951, 0.3732, 0.4476, 0.5167, 0.5797, 0.6365, 0.6871, 0.7317, 0.7707, 0.8047, 0.8341, 0.8595, 0.8812, 0.8998, 0.9156, 0.9291, 0.9405, 0.9501, 0.9583, 0.9651, 0.9709, 0.9757, 0.9798, 0.9832, 0.9860, 0.9884, 0.9903, 0.9920, 0.9934, 0.9945, 0.9954, 0.9962, 0.9969, 0.9974, 0.9979, 1)";

const reduceMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function sameRanges(a: DecorationSet, b: DecorationSet): boolean {
	if (a === b) return true;
	const ia = a.iter();
	const ib = b.iter();
	for (;;) {
		if (ia.value === null || ib.value === null) return ia.value === ib.value;
		if (ia.from !== ib.from || ia.to !== ib.to) return false;
		ia.next();
		ib.next();
	}
}

function linesOf(view: EditorView): Map<number, HTMLElement> {
	const out = new Map<number, HTMLElement>();
	for (const el of Array.from(view.contentDOM.children)) {
		if (!(el instanceof HTMLElement) || !el.classList.contains("cm-line")) continue;
		try {
			out.set(view.posAtDOM(el, 0), el);
		} catch {
			// not part of the document view
		}
	}
	return out;
}

/**
 * Called while the editor still shows the old text: notes where every line is, then, once
 * CodeMirror has drawn and scrolled, moves each line from its old place to its new one. The
 * text itself has not changed, so a line is known by where it starts. A paragraph that grew
 * unrolls downwards in step with the lines below it; lines that were off screen fade in.
 */
function glideFrom(view: EditorView) {
	if (reduceMotion()) return;
	const before = new Map<number, { top: number; height: number }>();
	for (const [pos, el] of linesOf(view)) {
		const r = el.getBoundingClientRect();
		before.set(pos, { top: r.top, height: r.height });
	}
	if (before.size === 0) return;
	// CodeMirror asks for its drawing frame at the end of this update; asking after it makes
	// this run in the same frame, after the new text is laid out and before it is painted.
	queueMicrotask(() =>
		requestAnimationFrame(() => {
			const box = view.scrollDOM.getBoundingClientRect();
			for (const [pos, el] of linesOf(view)) {
				const r = el.getBoundingClientRect();
				if (r.bottom < box.top - 40 || r.top > box.bottom + 40) continue;
				const old = before.get(pos);
				if (!old) {
					el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease-out" });
					continue;
				}
				const dy = Math.max(-box.height, Math.min(box.height, old.top - r.top));
				const grew = r.height - old.height;
				const frames: Keyframe[] = [{ transform: `translateY(${dy}px)` }, { transform: "none" }];
				if (grew > 2) {
					frames[0].clipPath = `inset(0 0 ${Math.round(grew)}px 0)`;
					frames[1].clipPath = "inset(0 0 0 0)";
				}
				if (Math.abs(dy) > 1 || grew > 2) el.animate(frames, { duration: 520, easing: SPRING });
			}
		}),
	);
}

const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

