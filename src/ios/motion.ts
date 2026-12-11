// Two small motions in the editor, after the DeepSeek Harness theme "dsh-claude-style" (MIT):
// the caret glides to where it goes, and text you type fades in.

import { Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, ViewUpdate, scrollPastEnd } from "@codemirror/view";

const reduceMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * The caret glides from place to place (80 ms) instead of jumping. The browser's caret cannot be
 * animated, so it is made transparent and one is drawn in its place. Whenever the drawn one
 * cannot be placed (text selected, no focus), the browser's own is back. While an input method is
 * composing (pinyin and the like) the drawn caret stays and follows the composition, as it does
 * in that theme, so typing Chinese glides the same as typing English.
 */
export const smoothCaret = ViewPlugin.fromClass(
	class {
		private el: HTMLElement;
		private shown = false;
		private queued = false;
		private alt = false;
		private glide = 0;
		private still = 0;
		private y = 0;

		constructor(private view: EditorView) {
			this.el = document.createElement("div");
			this.el.className = "mt-caret";
			view.scrollDOM.appendChild(this.el);
			view.contentDOM.addEventListener("compositionstart", this.queue);
			view.contentDOM.addEventListener("compositionend", this.settle);
			view.contentDOM.addEventListener("compositionupdate", this.queue);
			this.queue();
		}

		update(u: ViewUpdate) {
			if (u.selectionSet || u.docChanged || u.focusChanged || u.geometryChanged || u.viewportChanged) this.queue();
		}

		destroy() {
			cancelAnimationFrame(this.glide);
			cancelAnimationFrame(this.settling);
			clearTimeout(this.still);
			this.el.remove();
			this.view.dom.removeClass("mt-caret-on");
			this.view.contentDOM.removeEventListener("compositionstart", this.queue);
			this.view.contentDOM.removeEventListener("compositionend", this.settle);
			this.view.contentDOM.removeEventListener("compositionupdate", this.queue);
		}

		/** After a word is committed the browser may move the selection with no further event:
		 *  measure now, and again two frames later. */
		private settling = 0;
		private settle = () => {
			this.queue();
			cancelAnimationFrame(this.settling);
			this.settling = requestAnimationFrame(() => (this.settling = requestAnimationFrame(() => ((this.settling = 0), this.queue()))));
		};

		private queue = () => {
			if (this.queued) return;
			this.queued = true;
			this.view.requestMeasure({ read: (v) => this.read(v), write: (m) => this.write(m) });
		};

		private read(view: EditorView) {
			this.queued = false;
			const sel = view.state.selection.main;
			if (reduceMotion() || !view.hasFocus || !sel.empty) return null;
			// Composing: the browser's own selection is where the input method puts the caret,
			// which the editor's state may not have caught up with yet.
			const c = (view.composing && this.composingAt(view)) || view.coordsAtPos(sel.head, sel.assoc || 1) || view.coordsAtPos(sel.head, -1);
			if (!c || !(c.bottom > c.top)) return null;
			const box = view.scrollDOM.getBoundingClientRect();
			const s = view.scrollDOM;
			return { x: c.left - box.left - s.clientLeft + s.scrollLeft, y: c.top - box.top - s.clientTop + s.scrollTop, h: c.bottom - c.top };
		}

		/** Where the caret stands inside the word being composed, or null to ask the editor. */
		private composingAt(view: EditorView): { top: number; bottom: number; left: number } | null {
			const ds = document.getSelection();
			if (!ds || ds.rangeCount === 0 || !ds.isCollapsed) return null;
			const r = ds.getRangeAt(0);
			if (!view.contentDOM.contains(r.startContainer)) return null;
			const rect = r.getClientRects()[0] ?? r.getBoundingClientRect();
			return rect && rect.bottom > rect.top ? { top: rect.top, bottom: rect.bottom, left: rect.left } : null;
		}

		private write(m: { x: number; y: number; h: number } | null) {
			const el = this.el;
			if (!m) {
				clearTimeout(this.still);
				el.removeClass("is-moving");
				if (this.shown) {
					this.shown = false;
					el.removeClass("is-shown");
					this.view.dom.removeClass("mt-caret-on");
				}
				return;
			}
			const h = `${Math.round(m.h)}px`;
			const t = `translate(${Math.round(m.x * 2) / 2}px, ${Math.round(m.y * 2) / 2}px)`;
			if (this.shown && el.style.transform === t && el.style.height === h) return;
			// Gliding across lines (after Enter, or deleting back to the line above) draws a
			// diagonal streak across the text; the caret goes straight to its new line instead.
			const jump = !this.shown || Math.abs(m.y - this.y) > m.h / 2;
			this.y = m.y;
			// Appearing: straight to its place, not sliding in from where it last was. The glide
			// comes back a frame later, instead of by forcing the page to lay itself out again.
			if (jump) {
				cancelAnimationFrame(this.glide);
				el.style.transition = "none";
				this.glide = requestAnimationFrame(() => (el.style.transition = ""));
			}
			if (el.style.height !== h) el.style.height = h;
			el.style.transform = t;
			// Lit while it moves; the blink starts over from each new place, as the browser's does.
			// Two identical blinks take turns, so switching restarts it without a forced layout.
			el.toggleClass("mt-caret-alt", (this.alt = !this.alt));
			// "Blink only after a pause" (body.mt-calm-blink): lit while moving, blinking softly
			// once it has stood still for half a second.
			el.addClass("is-moving");
			clearTimeout(this.still);
			this.still = window.setTimeout(() => el.removeClass("is-moving"), CALM_MS);
			if (!this.shown) {
				this.shown = true;
				el.addClass("is-shown");
				this.view.dom.addClass("mt-caret-on");
			}
		}
	},
);

/** How long the caret must stand still before it starts to blink, with "blink only after a pause". */
const CALM_MS = 500;

const FADE_MS = 240;
const STEPS = 8;
/** A paste or a long insert appears at once; only typing fades. */
const MOST = 40;

/**
 * Text you type comes up to its colour over 240 ms. It is coloured through the browser's
 * highlights (CSS Custom Highlight API), so the editor's own text and markup are never touched,
 * and nothing happens where the browser has no highlights.
 */
export const fadeInText = ViewPlugin.fromClass(
	class {
		private runs: { from: number; to: number; t0: number }[] = [];
		/** Text an input method is still composing (pinyin and the like); it fades once, when committed. */
		private pending: { from: number; to: number } | null = null;
		private frame = 0;
		private later = 0;
		private painted = "";
		private names = Array.from({ length: STEPS }, (_, i) => `mt-fade-${i}`);

		constructor(private view: EditorView) {
			view.contentDOM.addEventListener("compositionend", this.ended);
		}

		update(u: ViewUpdate) {
			if (!u.docChanged) return;
			if (!hasHighlights() || reduceMotion()) {
				this.pending = null;
				return;
			}
			const map = (r: { from: number; to: number }) => ({ from: u.changes.mapPos(r.from, 1), to: u.changes.mapPos(r.to, -1) });
			this.runs = this.runs.map((r) => ({ ...r, ...map(r) })).filter((r) => r.to > r.from);
			if (this.pending) {
				const p = map(this.pending);
				this.pending = p.to > p.from ? p : null;
			}
			const now = performance.now();
			for (const tr of u.transactions) {
				if (!tr.docChanged || !tr.isUserEvent("input.type")) continue;
				const composing = tr.isUserEvent("input.type.compose");
				tr.changes.iterChangedRanges((_fa, _ta, fb, tb) => {
					if (tb <= fb) return;
					// Mapped through the later transactions of this update, if any.
					let from = fb;
					let to = tb;
					for (const later of u.transactions.slice(u.transactions.indexOf(tr) + 1)) {
						from = later.changes.mapPos(from, 1);
						to = later.changes.mapPos(to, -1);
					}
					if (to <= from) return;
					// While composing, every key replaces the word being built: fading each time
					// would keep the whole word faint and flickering. Remember it and fade it once.
					if (composing) this.pending = this.pending ? { from: Math.min(from, this.pending.from), to: Math.max(to, this.pending.to) } : { from, to };
					else if (to - from <= MOST) this.runs.push({ from, to, t0: now });
				}, true);
			}
			if (this.pending && !this.view.composing) this.commit(now);
			this.kick();
		}

		destroy() {
			this.view.contentDOM.removeEventListener("compositionend", this.ended);
			cancelAnimationFrame(this.frame);
			clearTimeout(this.later);
			this.clear();
		}

		/** The input method's last change can land just before or just after compositionend. */
		private ended = () => {
			clearTimeout(this.later);
			this.later = window.setTimeout(() => {
				if (this.pending && !this.view.composing) {
					this.commit(performance.now());
					this.kick();
				}
			}, 0);
		};

		private commit(now: number) {
			const p = this.pending;
			this.pending = null;
			if (p && p.to > p.from && p.to - p.from <= MOST) this.runs.push({ ...p, t0: now });
		}

		private kick() {
			if (this.runs.length && !this.frame) this.frame = requestAnimationFrame(this.paint);
		}

		private clear() {
			this.painted = "";
			const hl = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
			if (hl) for (const n of this.names) hl.delete(n);
		}

		private paint = (now: number) => {
			this.frame = 0;
			this.runs = this.runs.filter((r) => now - r.t0 < FADE_MS);
			const len = this.view.state.doc.length;
			const steps = this.runs.map((r) => Math.min(STEPS - 1, Math.floor(((now - r.t0) / FADE_MS) * STEPS)));
			// Eight steps over 240 ms: most frames change nothing, so they repaint nothing.
			const key = this.runs.map((r, i) => `${steps[i]}:${r.from}-${r.to}`).join(",");
			if (key !== this.painted) {
				this.painted = key;
				const groups: StaticRange[][] = this.names.map(() => []);
				this.runs.forEach((r, i) => {
					try {
						const a = this.view.domAtPos(Math.min(r.from, len));
						const b = this.view.domAtPos(Math.min(r.to, len));
						groups[steps[i]].push(new StaticRange({ startContainer: a.node, startOffset: a.offset, endContainer: b.node, endOffset: b.offset }));
					} catch {
						// not drawn (off screen, inside a widget): nothing to colour
					}
				});
				const hl = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
				const H = (window as unknown as { Highlight: new (...r: StaticRange[]) => unknown }).Highlight;
				this.names.forEach((n, i) => (groups[i].length ? hl.set(n, new H(...groups[i])) : hl.delete(n)));
			}
			if (this.runs.length) this.frame = requestAnimationFrame(this.paint);
		};
	},
);

const hasHighlights = () => typeof CSS !== "undefined" && "highlights" in CSS && typeof (window as unknown as { Highlight?: unknown }).Highlight === "function";

/** Where the line being written stays, as a share of the visible text area from its top. */
const TYPEWRITER_AT = 0.55;

/**
 * Typewriter scrolling: while you type, the line being written does not sink down to the
 * keyboard. Once it goes below a little past the middle of what you can see, the page glides
 * up to bring it back there. Only typing moves the page; tapping elsewhere or scrolling does
 * not, and it never pulls the page down when you write near the top.
 */
const typewriter = ViewPlugin.fromClass(
	class {
		private queued = false;
		private frame = 0;

		constructor(private view: EditorView) {}

		update(u: ViewUpdate) {
			if (!u.docChanged || this.queued || !u.view.hasFocus || !u.state.selection.main.empty) return;
			// Enter can come from the editor's own keymap or Obsidian's (lists, indents) without
			// an input label; it always asks to keep the caret in view.
			if (!u.transactions.some((tr) => tr.docChanged && (tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.scrollIntoView))) return;
			this.queued = true;
			// The editor scrolls the caret into view itself, after this update's measuring. Measuring
			// in the same pass saw the page before that scroll, so the two scrolls added up or
			// cancelled each other and the page jumped on a new line. Wait for the next frame.
			this.frame = requestAnimationFrame(() => {
				this.frame = 0;
				this.view.requestMeasure({ read: (v) => this.read(v), write: (d) => this.write(d) });
			});
		}

		destroy() {
			cancelAnimationFrame(this.frame);
		}

		private read(view: EditorView) {
			this.queued = false;
			const c = view.coordsAtPos(view.state.selection.main.head, -1) ?? view.coordsAtPos(view.state.selection.main.head, 1);
			if (!c) return 0;
			const box = view.scrollDOM.getBoundingClientRect();
			// With the keyboard up, what you can see may end above the editor's own bottom.
			const vv = window.visualViewport;
			const bottom = Math.min(box.bottom, vv ? vv.offsetTop + vv.height : box.bottom);
			if (bottom - box.top < 120) return 0;
			const target = box.top + (bottom - box.top) * TYPEWRITER_AT;
			const d = c.bottom - target;
			return d > 4 ? d : 0;
		}

		private write(d: number) {
			if (!d) return;
			this.view.scrollDOM.scrollBy({ top: d, behavior: reduceMotion() ? "auto" : "smooth" });
		}
	},
);

/** Typewriter scrolling, with room after the last line so the end of a note can rise too. */
export const typewriterScroll: Extension = [typewriter, scrollPastEnd()];
