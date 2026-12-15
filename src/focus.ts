// 专注写作: one tap hides the bars and buttons around a note; only the paragraph being written
// stays bright, the rest fade back, and the text fades out at the top and bottom edges.

import { RangeSetBuilder, StateEffect } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";

const current = Decoration.line({ class: "mt-focus-cur" });

/** Whether focus mode is on, for the editors (set by FocusMode before it tells them). */
let focusOn = false;
/** Whether focus mode is on right now. */
export const isFocusOn = () => focusOn;
/** Sent to every editor when focus mode turns on or off, so it marks or unmarks at once. */
export const focusToggled = StateEffect.define<null>();

/**
 * Marks the lines of the paragraph the cursor is in (the run of non-blank lines around it).
 * It only marks; the dimming lives in styles.css under body.mt-focus. Outside focus mode it
 * marks nothing at all, so typing and moving the cursor cost nothing extra there.
 */
export const focusParagraph = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;
		constructor(view: EditorView) {
			this.decorations = focusOn ? mark(view) : Decoration.none;
		}
		update(u: ViewUpdate) {
			const toggled = u.transactions.some((t) => t.effects.some((e) => e.is(focusToggled)));
			if (!focusOn) {
				if (toggled || this.decorations.size) this.decorations = Decoration.none;
				return;
			}
			if (toggled || u.docChanged || u.selectionSet) this.decorations = mark(u.view);
		}
	},
	{ decorations: (v) => v.decorations },
);

/** How far a paragraph is looked for in each direction; a longer one is cut there. */
const MOST_LINES = 400;

function mark(view: EditorView): DecorationSet {
	const doc = view.state.doc;
	const blank = (n: number) => doc.line(n).text.trim() === "";
	const at = doc.lineAt(view.state.selection.main.head).number;
	const b = new RangeSetBuilder<Decoration>();
	if (blank(at)) {
		b.add(doc.line(at).from, doc.line(at).from, current);
		return b.finish();
	}
	let first = at;
	let last = at;
	while (first > 1 && at - first < MOST_LINES && !blank(first - 1)) first--;
	while (last < doc.lines && last - at < MOST_LINES && !blank(last + 1)) last++;
	for (let n = first; n <= last; n++) b.add(doc.line(n).from, doc.line(n).from, current);
	return b.finish();
}

/** How long the bars take to fade before they are taken out (and after they come back). */
const FADE_MS = 220;

/**
 * Focus mode for the whole window. The bars first fade (body.mt-focus-fading), then leave the
 * layout (body.mt-focus); leaving runs the same steps backwards. A small 完成 button stays in the
 * corner to come back out, and Esc does the same.
 */
export class FocusMode {
	on = false;
	private exit: HTMLElement | null = null;
	private timer = 0;

	constructor(private onChange: (on: boolean) => void) {}

	toggle() {
		this.set(!this.on);
	}

	set(on: boolean) {
		if (on === this.on) return;
		this.on = on;
		focusOn = on;
		window.clearTimeout(this.timer);
		const body = document.body;
		const quick = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
		if (on) {
			body.addClass("mt-focus-fading");
			this.timer = window.setTimeout(() => body.addClass("mt-focus"), quick ? 0 : FADE_MS);
			this.showExit();
			document.addEventListener("keydown", this.onKey, true);
		} else {
			body.removeClass("mt-focus");
			// One frame with the bars back in the layout but still transparent, so they fade in.
			this.timer = window.setTimeout(() => body.removeClass("mt-focus-fading"), quick ? 0 : 20);
			this.hideExit();
			document.removeEventListener("keydown", this.onKey, true);
		}
		this.onChange(on);
	}

	destroy() {
		focusOn = false;
		window.clearTimeout(this.timer);
		document.body.removeClass("mt-focus", "mt-focus-fading");
		this.exit?.remove();
		this.exit = null;
		document.removeEventListener("keydown", this.onKey, true);
	}

	private onKey = (e: KeyboardEvent) => {
		if (e.key === "Escape" && !document.querySelector(".modal-container, .menu, .suggestion-container")) {
			e.preventDefault();
			this.set(false);
		}
	};

	private showExit() {
		if (this.exit) return;
		const b = document.createElement("button");
		b.className = "mt-focus-exit";
		b.textContent = "完成";
		b.setAttribute("aria-label", "退出专注写作");
		// Keep the editor's focus (and the keyboard on a phone) when the button is pressed.
		b.addEventListener("mousedown", (e) => e.preventDefault());
		b.addEventListener("click", () => this.set(false));
		document.body.appendChild(b);
		this.exit = b;
		requestAnimationFrame(() => b.addClass("is-shown"));
	}

	private hideExit() {
		const b = this.exit;
		if (!b) return;
		this.exit = null;
		b.removeClass("is-shown");
		window.setTimeout(() => b.remove(), FADE_MS);
	}
}
