// Two small motions in the editor, after the DeepSeek Harness theme "dsh-claude-style" (MIT):
// the caret glides to where it goes, and text you type fades in.

import { EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";

const reduceMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * The caret glides from place to place (80 ms) instead of jumping. The browser's caret cannot be
 * animated, so it is made transparent and one is drawn in its place. Whenever the drawn one
 * cannot be placed (text selected, a word being composed, no focus), the browser's own is back.
 */
export const smoothCaret = ViewPlugin.fromClass(
	class {
		private el: HTMLElement;
		private shown = false;
		private queued = false;

		constructor(private view: EditorView) {
			this.el = document.createElement("div");
			this.el.className = "mt-caret";
			view.scrollDOM.appendChild(this.el);
			view.contentDOM.addEventListener("compositionstart", this.queue);
			view.contentDOM.addEventListener("compositionend", this.queue);
			this.queue();
		}

		update(u: ViewUpdate) {
			if (u.selectionSet || u.docChanged || u.focusChanged || u.geometryChanged || u.viewportChanged) this.queue();
		}

		destroy() {
			this.el.remove();
			this.view.dom.removeClass("mt-caret-on");
			this.view.contentDOM.removeEventListener("compositionstart", this.queue);
			this.view.contentDOM.removeEventListener("compositionend", this.queue);
		}

		private queue = () => {
			if (this.queued) return;
			this.queued = true;
			this.view.requestMeasure({ read: (v) => this.read(v), write: (m) => this.write(m) });
		};

		private read(view: EditorView) {
			this.queued = false;
			const sel = view.state.selection.main;
			if (reduceMotion() || !view.hasFocus || !sel.empty || view.composing) return null;
			const c = view.coordsAtPos(sel.head, sel.assoc || 1) ?? view.coordsAtPos(sel.head, -1);
			if (!c) return null;
			const box = view.scrollDOM.getBoundingClientRect();
			const s = view.scrollDOM;
			return { x: c.left - box.left - s.clientLeft + s.scrollLeft, y: c.top - box.top - s.clientTop + s.scrollTop, h: c.bottom - c.top };
		}

		private write(m: { x: number; y: number; h: number } | null) {
			const el = this.el;
			if (!m) {
				if (this.shown) {
					this.shown = false;
					el.removeClass("is-shown");
					this.view.dom.removeClass("mt-caret-on");
				}
				return;
			}
			// Appearing: straight to its place, not sliding in from where it last was.
			if (!this.shown) el.style.transition = "none";
			el.style.height = `${Math.round(m.h)}px`;
			el.style.transform = `translate(${Math.round(m.x * 2) / 2}px, ${Math.round(m.y * 2) / 2}px)`;
			// Lit while it moves; the blink starts over from each new place, as the browser's does.
			el.style.animation = "none";
			void el.offsetWidth;
			el.style.animation = "";
			if (!this.shown) {
				this.shown = true;
				el.addClass("is-shown");
				this.view.dom.addClass("mt-caret-on");
				void el.offsetWidth;
				el.style.transition = "";
			}
		}
	},
);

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
		private frame = 0;
		private names = Array.from({ length: STEPS }, (_, i) => `mt-fade-${i}`);

		constructor(private view: EditorView) {}

		update(u: ViewUpdate) {
			if (!u.docChanged || !hasHighlights() || reduceMotion()) return;
			this.runs = this.runs
				.map((r) => ({ ...r, from: u.changes.mapPos(r.from, 1), to: u.changes.mapPos(r.to, -1) }))
				.filter((r) => r.to > r.from);
			const now = performance.now();
			for (const tr of u.transactions) {
				if (!tr.docChanged || !tr.isUserEvent("input.type")) continue;
				tr.changes.iterChangedRanges((_fa, _ta, fb, tb) => {
					if (tb > fb && tb - fb <= MOST) {
						// Mapped through the later transactions of this update, if any.
						let from = fb;
						let to = tb;
						for (const later of u.transactions.slice(u.transactions.indexOf(tr) + 1)) {
							from = later.changes.mapPos(from, 1);
							to = later.changes.mapPos(to, -1);
						}
						if (to > from) this.runs.push({ from, to, t0: now });
					}
				}, true);
			}
			if (this.runs.length && !this.frame) this.frame = requestAnimationFrame(this.paint);
		}

		destroy() {
			cancelAnimationFrame(this.frame);
			this.clear();
		}

		private clear() {
			const hl = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
			if (hl) for (const n of this.names) hl.delete(n);
		}

		private paint = (now: number) => {
			this.frame = 0;
			this.runs = this.runs.filter((r) => now - r.t0 < FADE_MS);
			const groups: StaticRange[][] = this.names.map(() => []);
			const len = this.view.state.doc.length;
			for (const r of this.runs) {
				const step = Math.min(STEPS - 1, Math.floor(((now - r.t0) / FADE_MS) * STEPS));
				try {
					const a = this.view.domAtPos(Math.min(r.from, len));
					const b = this.view.domAtPos(Math.min(r.to, len));
					groups[step].push(new StaticRange({ startContainer: a.node, startOffset: a.offset, endContainer: b.node, endOffset: b.offset }));
				} catch {
					// not drawn (off screen, inside a widget): nothing to colour
				}
			}
			const hl = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
			const H = (window as unknown as { Highlight: new (...r: StaticRange[]) => unknown }).Highlight;
			this.names.forEach((n, i) => (groups[i].length ? hl.set(n, new H(...groups[i])) : hl.delete(n)));
			if (this.runs.length) this.frame = requestAnimationFrame(this.paint);
		};
	},
);

const hasHighlights = () => typeof CSS !== "undefined" && "highlights" in CSS && typeof (window as unknown as { Highlight?: unknown }).Highlight === "function";
