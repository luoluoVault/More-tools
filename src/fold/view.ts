import { ItemView, Keymap, MarkdownRenderer, Scope, TFile, ViewStateResult, WorkspaceLeaf, debounce, requestUrl } from "obsidian";
import { Block, SENTENCE_MARK, Unit, parseBlocks, unitsOf } from "./blocks";
import { AiConfig, ChatFn, Pick, pickSentences, trivialPick } from "./ai";
import type MoreToolsPlugin from "../main";

export const FOLD_VIEW = "more-tools-fold";

const LEVELS = ["原文", "关键句", "骨架", "标题"] as const;
type Level = 1 | 2 | 3 | 4;

export const chatWithRequestUrl: ChatFn = async (config, system, user) => {
	const res = await requestUrl({
		url: config.baseUrl.replace(/\/+$/, "") + "/chat/completions",
		method: "POST",
		contentType: "application/json",
		headers: { Authorization: `Bearer ${config.apiKey}` },
		body: JSON.stringify({
			model: config.model,
			temperature: 0,
			response_format: { type: "json_object" },
			messages: [
				{ role: "system", content: system },
				{ role: "user", content: user },
			],
		}),
		throw: false,
	});
	if (res.status !== 200) {
		let msg: string | undefined;
		try {
			msg = (res.json as { error?: { message?: string } } | undefined)?.error?.message;
		} catch {
			// not a JSON error body
		}
		throw new Error(`${res.status}${msg ? " " + msg : ""}`);
	}
	return (res.json as { choices: { message: { content: string } }[] }).choices[0].message.content;
};

export class FoldView extends ItemView {
	private file: TFile | null = null;
	private level: Level;
	private quiz = false;

	private barEl!: HTMLElement;
	private segEls: HTMLElement[] = [];
	private quizEl!: HTMLElement;
	private progressEl!: HTMLElement;
	private statusEl!: HTMLElement;
	private bodyEl!: HTMLElement;

	private units = new Map<HTMLElement, Unit>();
	private renderId = 0;
	private loading = false;
	/** Where the reader was when the level last changed; kept until they scroll themselves. */
	private pinned: { el: HTMLElement; offset: number } | null = null;
	private ownScrollUntil = 0;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: MoreToolsPlugin,
	) {
		super(leaf);
		this.level = plugin.settings.lastLevel;
		this.scope = new Scope(this.app.scope);
		for (const n of [1, 2, 3, 4] as Level[]) {
			this.scope.register([], String(n), () => {
				this.setLevel(n);
				return false;
			});
		}
	}

	getViewType() {
		return FOLD_VIEW;
	}
	getDisplayText() {
		return this.file?.basename ?? "折叠阅读";
	}
	getIcon() {
		return "layers";
	}

	getState() {
		return { file: this.file?.path, level: this.level };
	}

	async setState(state: { file?: string; level?: Level }, result: ViewStateResult) {
		if (state.level) this.level = state.level;
		const file = state.file ? this.app.vault.getAbstractFileByPath(state.file) : null;
		this.file = file instanceof TFile ? file : null;
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		await this.renderNote();
		await super.setState(state, result);
	}

	async onOpen() {
		const root = this.contentEl;
		root.empty();
		root.addClass("mt-fold");

		this.addAction("pencil", "编辑", () => {
			if (this.file) this.leaf.setViewState({ type: "markdown", state: { file: this.file.path } });
		});

		this.barEl = root.createDiv({ cls: "mt-bar" });
		const seg = this.barEl.createDiv({ cls: "mt-seg" });
		this.segEls = LEVELS.map((name, i) => {
			const el = seg.createEl("button", { text: name, cls: "mt-seg-btn" });
			el.addEventListener("click", () => this.setLevel((i + 1) as Level));
			return el;
		});
		this.quizEl = this.barEl.createEl("button", { text: "自测", cls: "mt-quiz-btn" });
		this.quizEl.addEventListener("click", () => this.setQuiz(!this.quiz));
		this.progressEl = this.barEl.createDiv({ cls: "mt-progress" });
		this.statusEl = root.createDiv({ cls: "mt-status" });

		this.bodyEl = root.createDiv({ cls: "mt-body markdown-rendered" });
		this.bodyEl.addEventListener("click", (e) => this.onBodyClick(e));
		this.bindZoomGestures();
		this.registerDomEvent(this.contentEl, "scroll", () => {
			if (Date.now() > this.ownScrollUntil) this.pinned = null;
		});

		this.registerEvent(
			this.app.vault.on(
				"modify",
				debounce((f) => {
					if (f === this.file) this.renderNote();
				}, 600, true),
			),
		);
		this.applyLevel();
	}

	// ---------- rendering ----------

	private async renderNote() {
		if (!this.bodyEl) return;
		const id = ++this.renderId;
		const anchor = this.captureAnchor();
		const body = this.bodyEl;
		const file = this.file;
		this.units.clear();
		this.pinned = null;
		body.empty();
		this.statusEl.empty();
		if (!file) return;

		const text = await this.app.vault.cachedRead(file);
		if (id !== this.renderId) return;
		const blocks = parseBlocks(text);

		body.createEl("h1", { text: file.basename, cls: "mt-title" });
		const jobs: Promise<void>[] = [];
		for (const b of blocks) jobs.push(...this.renderBlock(b, body, file.path));
		await Promise.all(jobs);
		if (id !== this.renderId) return;

		this.segEls[3].toggleClass("is-disabled", !blocks.some((b) => b.kind === "heading"));
		this.applyPicks();
		this.applyLevel();
		this.restoreAnchor(anchor);
		this.fetchPicks(file, id);
	}

	private renderBlock(b: Block, parent: HTMLElement, path: string): Promise<void>[] {
		const render = (md: string, el: HTMLElement) => MarkdownRenderer.render(this.app, md, el, path, this);
		if (b.kind === "heading") {
			const el = parent.createDiv({ cls: "mt-heading" });
			return [render(b.raw, el)];
		}
		if (b.kind === "other") {
			return [render(b.raw, parent.createDiv({ cls: "mt-other" }))];
		}
		if (b.kind === "para") {
			const el = parent.createDiv({ cls: b.quote ? "mt-unit mt-quote" : "mt-unit" });
			return [this.renderUnit(b.unit, el, render)];
		}
		const list = parent.createDiv({ cls: "mt-list" });
		return b.items.map((it) => {
			const row = list.createDiv({ cls: "mt-unit mt-li" });
			row.style.setProperty("--mt-depth", String(it.depth));
			row.createSpan({ cls: "mt-marker", text: it.marker });
			return this.renderUnit(it.unit, row.createDiv({ cls: "mt-li-body" }), render, row);
		});
	}

	private async renderUnit(
		unit: Unit,
		el: HTMLElement,
		render: (md: string, el: HTMLElement) => Promise<void>,
		unitEl: HTMLElement = el,
	) {
		this.units.set(unitEl, unit);
		await render(unit.sentences.join(SENTENCE_MARK), el);
		// Wrap the text of each sentence in a span tagged with its number.
		const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		const nodes: Text[] = [];
		while (walker.nextNode()) nodes.push(walker.currentNode as Text);
		let s = 0;
		for (const node of nodes) {
			const parts = node.data.split(SENTENCE_MARK);
			const frag = document.createDocumentFragment();
			parts.forEach((part, k) => {
				if (k > 0) s++;
				if (part === "") return;
				const span = createSpan({ cls: "mt-s", text: part });
				span.dataset.s = String(s);
				frag.appendChild(span);
			});
			node.replaceWith(frag);
		}
	}

	// ---------- AI picks ----------

	private pickFor(unit: Unit): Pick | null {
		return trivialPick(unit) ?? this.plugin.cache.get(unit.hash) ?? null;
	}

	private applyPicks() {
		for (const [el, unit] of this.units) {
			const pick = this.pickFor(unit);
			if (!pick) continue;
			el.addClass("mt-ready");
			el.querySelectorAll<HTMLElement>(".mt-s").forEach((span) => {
				const s = Number(span.dataset.s);
				span.toggleClass("mt-k", pick.key.includes(s));
				span.toggleClass("mt-c", s === pick.core);
			});
		}
	}

	private async fetchPicks(file: TFile, id: number) {
		const todo = [...new Map([...this.units.values()].filter((u) => !this.pickFor(u)).map((u) => [u.hash, u])).values()];
		if (todo.length === 0 || this.loading) return;
		const { apiKey, baseUrl, model } = this.plugin.settings;
		if (!apiKey) {
			this.showStatus("需要 DeepSeek 密钥才能折叠成关键句和骨架", "去设置", () => this.plugin.openSettings());
			return;
		}
		const config: AiConfig = { apiKey, baseUrl, model };
		this.loading = true;
		this.progressEl.addClass("is-active");
		const { missing, error } = await pickSentences(chatWithRequestUrl, config, file.basename, todo, (picks) => {
			this.plugin.addPicks(picks);
			if (id === this.renderId) this.applyPicks();
		});
		this.loading = false;
		this.progressEl.removeClass("is-active");
		if (id !== this.renderId) {
			// The note changed meanwhile: fetch what the new text still lacks.
			if (this.file) this.fetchPicks(this.file, this.renderId);
			return;
		}
		if (missing > 0) {
			const why = error ? `：${error}` : "";
			this.showStatus(`有 ${missing} 段没取到关键句${why}`, "重试", () => {
				this.statusEl.empty();
				this.fetchPicks(file, this.renderId);
			});
		}
	}

	private showStatus(text: string, action: string, onClick: () => void) {
		this.statusEl.empty();
		this.statusEl.createSpan({ text });
		const btn = this.statusEl.createEl("a", { text: action, cls: "mt-status-action" });
		btn.addEventListener("click", onClick);
	}

	// ---------- levels ----------

	setLevel(level: Level) {
		if (level === 4 && this.segEls[3]?.hasClass("is-disabled")) return;
		if (level === this.level) return;
		const anchor = this.pinned ?? this.captureAnchor();
		this.level = level;
		this.bodyEl.querySelectorAll(".mt-open").forEach((el) => el.removeClass("mt-open"));
		this.applyLevel();
		this.restoreAnchor(anchor);
		this.pinned = anchor;
		this.plugin.rememberLevel(level);
		this.app.workspace.requestSaveLayout();
	}

	private setQuiz(on: boolean) {
		this.quiz = on;
		this.bodyEl.querySelectorAll(".mt-revealed").forEach((el) => el.removeClass("mt-revealed"));
		this.applyLevel();
	}

	private applyLevel() {
		if (!this.bodyEl) return;
		for (const n of [1, 2, 3, 4]) this.contentEl.toggleClass(`mt-level-${n}`, n === this.level);
		this.contentEl.toggleClass("mt-quizzing", this.quiz && this.level === 3);
		this.segEls.forEach((el, i) => el.toggleClass("is-active", i + 1 === this.level));
		this.quizEl.toggleClass("is-active", this.quiz);
		this.quizEl.toggle(this.level === 3);
		this.bodyEl.removeClass("mt-fade");
		void this.bodyEl.offsetWidth; // restart the fade animation
		this.bodyEl.addClass("mt-fade");
	}

	// Keep the block at the top of the screen in place when the level changes.
	private captureAnchor(): { el: HTMLElement; offset: number } | null {
		if (!this.bodyEl) return null;
		const top = this.contentEl.getBoundingClientRect().top + this.barEl.offsetHeight;
		const blocks = this.bodyEl.querySelectorAll<HTMLElement>(".mt-heading, .mt-unit, .mt-other");
		for (const el of Array.from(blocks)) {
			if (el.offsetParent === null) continue;
			const r = el.getBoundingClientRect();
			if (r.bottom > top) return { el, offset: r.top - top };
		}
		return null;
	}

	private restoreAnchor(anchor: { el: HTMLElement; offset: number } | null) {
		if (!anchor || !anchor.el.isConnected) return;
		let el: HTMLElement | null = anchor.el;
		const all = Array.from(this.bodyEl.querySelectorAll<HTMLElement>(".mt-heading, .mt-unit, .mt-other"));
		let i = all.indexOf(el);
		while (el && el.offsetParent === null) el = i > 0 ? all[--i] : null;
		if (!el) return;
		const top = this.contentEl.getBoundingClientRect().top + this.barEl.offsetHeight;
		this.ownScrollUntil = Date.now() + 150;
		this.contentEl.scrollTop += el.getBoundingClientRect().top - top - (el === anchor.el ? anchor.offset : 0);
	}

	// ---------- interaction ----------

	private onBodyClick(e: MouseEvent) {
		const target = e.target as HTMLElement;
		const link = target.closest("a");
		if (link) {
			if (link.hasClass("internal-link")) {
				e.preventDefault();
				const href = link.getAttribute("data-href") ?? link.getAttribute("href") ?? "";
				this.app.workspace.openLinkText(href, this.file?.path ?? "", Keymap.isModEvent(e));
			}
			return;
		}
		if (activeWindow.getSelection()?.toString()) return;

		const heading = target.closest<HTMLElement>(".mt-heading");
		if (heading && this.level === 4) {
			this.level = 1;
			this.applyLevel();
			this.plugin.rememberLevel(1);
			heading.scrollIntoView({ block: "start" });
			this.contentEl.scrollTop -= this.barEl.offsetHeight;
			return;
		}

		const unit = target.closest<HTMLElement>(".mt-unit");
		if (!unit || !unit.hasClass("mt-ready") || (this.level !== 2 && this.level !== 3)) return;
		if (this.quiz && this.level === 3) unit.toggleClass("mt-revealed", !unit.hasClass("mt-revealed"));
		else unit.toggleClass("mt-open", !unit.hasClass("mt-open"));
	}

	// Ctrl/⌘ + scroll and two-finger pinch fold and unfold, like zooming a map.
	private bindZoomGestures() {
		let acc = 0;
		let last = 0;
		this.registerDomEvent(
			this.contentEl,
			"wheel",
			(e: WheelEvent) => {
				if (!e.ctrlKey && !e.metaKey) return;
				e.preventDefault();
				acc += e.deltaY;
				const now = Date.now();
				if (Math.abs(acc) < 60 || now - last < 250) return;
				this.step(acc > 0 ? 1 : -1);
				acc = 0;
				last = now;
			},
			{ passive: false },
		);

		let base = 0;
		const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
		this.registerDomEvent(this.contentEl, "touchstart", (e: TouchEvent) => {
			base = e.touches.length === 2 ? dist(e.touches) : 0;
		});
		this.registerDomEvent(
			this.contentEl,
			"touchmove",
			(e: TouchEvent) => {
				if (e.touches.length !== 2 || base === 0) return;
				e.preventDefault();
				const ratio = dist(e.touches) / base;
				if (ratio < 0.75 || ratio > 1.35) {
					this.step(ratio < 1 ? 1 : -1);
					base = dist(e.touches);
				}
			},
			{ passive: false },
		);
	}

	/** +1 folds one level further, -1 unfolds one level. */
	private step(dir: 1 | -1) {
		let next = this.level + dir;
		if (next === 4 && this.segEls[3].hasClass("is-disabled")) next = 3;
		if (next >= 1 && next <= 4) this.setLevel(next as Level);
	}
}
