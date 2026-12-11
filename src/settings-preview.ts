// Small moving samples beside the typing switches on the settings page: each one shows what
// its switch does, and changes the moment the switch is flipped.

export type SampleKind = "glide" | "fade" | "calm" | "typewriter";

const TEXT = "慢慢写，光标跟着走。";
const CHAR_MS = 150;
const REST_MS = 2200;
const LINE_MS = 650;
const LINES = 9;
/** Bar widths for the typewriter sample, in percent of the line. */
const WIDTHS = [92, 78, 96, 64, 88, 72, 94, 58, 84];

const still = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export class Sample {
	readonly el: HTMLElement;
	private timer = 0;
	private frame = 0;
	private on: boolean;

	constructor(
		private kind: SampleKind,
		on: boolean,
	) {
		this.on = on;
		this.el = document.createElement("div");
		this.el.className = `mt-sample mt-sample-${kind}`;
		this.el.setAttribute("aria-hidden", "true");
		this.start();
	}

	set(on: boolean) {
		if (on === this.on) return;
		this.on = on;
		this.start();
	}

	stop() {
		window.clearTimeout(this.timer);
		cancelAnimationFrame(this.frame);
	}

	private start() {
		this.stop();
		this.el.empty();
		this.el.toggleClass("is-on", this.on);
		if (this.kind === "typewriter") this.typewriter();
		else this.line();
	}

	/** One line typed out character by character, then a rest, then again. */
	private line() {
		const kind = this.kind;
		const row = this.el.createDiv("mt-sample-line");
		const text = row.createSpan("mt-sample-text");
		// The fade sample has no caret, so only the text shows the difference.
		const caret = kind === "fade" ? null : row.createDiv("mt-sample-caret");
		const glide = kind === "glide" ? this.on : true;
		this.el.toggleClass("is-calm", kind === "calm" && this.on);
		const place = (smooth: boolean) => {
			if (!caret) return;
			caret.style.transition = smooth && glide ? "" : "none";
			caret.toggleClass("is-glide", glide);
			caret.style.transform = `translateX(${text.offsetWidth}px)`;
		};
		if (still()) {
			text.setText(TEXT);
			place(false);
			return;
		}
		let i = 0;
		const step = () => {
			if (i === 0) {
				text.empty();
				place(false);
			}
			if (i < TEXT.length) {
				const ch = text.createSpan({ cls: "mt-sample-ch", text: TEXT[i] });
				if (kind === "fade" && this.on) ch.addClass("is-fade");
				i++;
				caret?.addClass("is-typing");
				place(true);
				this.timer = window.setTimeout(step, CHAR_MS);
			} else {
				caret?.removeClass("is-typing");
				i = 0;
				this.timer = window.setTimeout(step, REST_MS);
			}
		};
		this.frame = requestAnimationFrame(step);
	}

	/** Lines being written above a keyboard: with the switch on, the line being written stays
	 *  in the middle; off, it is pushed down against the keyboard. */
	private typewriter() {
		const page = this.el.createDiv("mt-tw-page");
		this.el.createDiv("mt-tw-kb");
		const offset = (k: number) => Math.min(0, (this.on ? 20 : 42) - 16 * k);
		const add = (k: number) => {
			const bar = page.createDiv("mt-tw-bar");
			bar.style.width = `${WIDTHS[k % WIDTHS.length]}%`;
			page.querySelector(".is-current")?.removeClass("is-current");
			bar.addClass("is-current");
		};
		if (still()) {
			for (let k = 0; k < 5; k++) add(k);
			page.style.transform = `translateY(${offset(4)}px)`;
			return;
		}
		let k = 0;
		const step = () => {
			if (k === LINES) {
				page.empty();
				page.removeClass("is-smooth");
				page.style.transform = "";
				k = 0;
			}
			add(k);
			page.toggleClass("is-smooth", this.on && k > 0);
			page.style.transform = `translateY(${offset(k)}px)`;
			k++;
			this.timer = window.setTimeout(step, k === LINES ? REST_MS : LINE_MS);
		};
		this.frame = requestAnimationFrame(step);
	}
}
