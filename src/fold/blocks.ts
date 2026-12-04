// Splits a note into blocks for the fold view, and paragraphs into sentences.
// Everything here is pure so it can be tested outside Obsidian.

/** Joins sentences in the markdown sent to the renderer, so each sentence can be found again. */
export const SENTENCE_MARK = "";

/** A paragraph, quote or list item: the thing whose sentences get picked. */
export interface Unit {
	/** The markdown of the unit, without list marker or quote marks. */
	text: string;
	/** Pieces of `text`, in order; joined they give `text` back exactly. */
	sentences: string[];
	/** Stable id of the text, used as the cache key for the AI's picks. */
	hash: string;
	/** Where each line of `text` sits in the note: document offset and length. */
	pieces: Piece[];
	/** An item of a list rather than a paragraph. */
	list?: boolean;
}

export interface Piece {
	from: number;
	len: number;
}

/** First and last line (0-based, inclusive) of a block in the note. */
interface Lines {
	start: number;
	end: number;
}

export type Block = Lines &
	(
		| { kind: "heading"; level: number; raw: string }
		| { kind: "para"; quote: boolean; unit: Unit }
		| { kind: "list"; items: { depth: number; marker: string; unit: Unit }[] }
		| { kind: "other"; raw: string }
	);

// Pieces of a line that never contain a sentence break.
const PROTECTED = new RegExp(
	[
		"(`+)[\\s\\S]*?\\1",
		"\\$\\$[\\s\\S]*?\\$\\$",
		"\\$(?!\\s)[^$\\n]*?[^\\s$]\\$",
		"!?\\[\\[[^\\]\\n]*\\]\\]",
		"!?\\[[^\\]\\n]*\\]\\([^)\\n]*\\)",
		"<[^>\\n]+>",
		"[a-zA-Z][a-zA-Z0-9+.-]*://[^\\s<>()\\[\\]]+",
		"%%[\\s\\S]*?%%",
	].join("|"),
	"g",
);

const END = "。！？!?…";
const CLOSERS = "”’」』）)]】》\"'*_~";

export function splitSentences(text: string): string[] {
	const guarded = new Uint8Array(text.length);
	PROTECTED.lastIndex = 0;
	let m: RegExpExecArray | null;
	while ((m = PROTECTED.exec(text)) !== null) {
		guarded.fill(1, m.index, m.index + m[0].length);
		if (m[0].length === 0) PROTECTED.lastIndex++;
	}

	const out: string[] = [];
	let start = 0;
	let i = 0;
	while (i < text.length) {
		const c = text[i];
		let cut = -1;
		if (!guarded[i]) {
			if (c === "\n") {
				cut = i + 1;
			} else if (END.includes(c) || (c === "." && isEnglishStop(text, i))) {
				let j = i + 1;
				while (j < text.length && (END.includes(text[j]) || text[j] === ".")) j++;
				while (j < text.length && CLOSERS.includes(text[j])) j++;
				while (j < text.length && (text[j] === " " || text[j] === "\t")) j++;
				if (j < text.length && text[j] === "\n") j++;
				cut = j;
			}
		}
		if (cut > 0) {
			if (text.slice(start, cut).trim() !== "") {
				out.push(text.slice(start, cut));
				start = cut;
			}
			i = cut;
		} else {
			i++;
		}
	}
	const rest = text.slice(start);
	if (rest.trim() !== "" || out.length === 0) out.push(rest);
	else out[out.length - 1] += rest;
	return out;
}

// "." ends an English sentence when a space follows and the next word starts like a sentence.
function isEnglishStop(text: string, i: number): boolean {
	if (i + 1 >= text.length) return true;
	if (text[i + 1] !== " ") return false;
	const next = text.slice(i + 1).trimStart()[0];
	return next === undefined || /[A-Z0-9"“‘'(㐀-鿿]/.test(next);
}

/** cyrb53: a small, fast string hash. */
function hash(str: string): string {
	let h1 = 0xdeadbeef;
	let h2 = 0x41c6ce57;
	for (let i = 0; i < str.length; i++) {
		const ch = str.charCodeAt(i);
		h1 = Math.imul(h1 ^ ch, 2654435761);
		h2 = Math.imul(h2 ^ ch, 1597334677);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function makeUnit(text: string, pieces: Piece[] = []): Unit {
	const t = text.replace(/\s+$/, "");
	// The version prefix changes every cached pick if the sentence rules ever change.
	return { text: t, sentences: splitSentences(t), hash: hash("s1|" + t), pieces };
}

function unitFromPieces(parts: { text: string; from: number }[]): Unit {
	return makeUnit(
		parts.map((p) => p.text).join("\n"),
		parts.map((p) => ({ from: p.from, len: p.text.length })),
	);
}

/**
 * Document offset of a position in a unit's text. A position at the start of a
 * line maps to the end of the line before it when `atEnd` is false, so a hidden
 * range swallows the line break and any quote or indent between the lines.
 */
export function docOffset(unit: Unit, offset: number, atEnd: boolean): number {
	let start = 0;
	for (let k = 0; k < unit.pieces.length; k++) {
		const p = unit.pieces[k];
		if (offset === start && k > 0 && !atEnd) {
			const prev = unit.pieces[k - 1];
			return prev.from + prev.len;
		}
		if (offset <= start + p.len) return p.from + (offset - start);
		start += p.len + 1;
	}
	const last = unit.pieces[unit.pieces.length - 1];
	return last ? last.from + last.len : 0;
}

/** Document ranges covering text[a, b), one per line, without line breaks or quote marks. */
export function docRanges(unit: Unit, a: number, b: number): [number, number][] {
	const out: [number, number][] = [];
	let start = 0;
	for (const p of unit.pieces) {
		const lo = Math.max(a, start);
		const hi = Math.min(b, start + p.len);
		if (lo < hi) out.push([p.from + lo - start, p.from + hi - start]);
		start += p.len + 1;
	}
	return out;
}

/** Start offset in the unit's text of each sentence, plus the text length at the end. */
export function sentenceStarts(unit: Unit): number[] {
	const starts = [0];
	for (const s of unit.sentences) starts.push(starts[starts.length - 1] + s.length);
	starts[starts.length - 1] = Math.min(starts[starts.length - 1], unit.text.length);
	return starts;
}

const HEADING = /^(#{1,6})\s+\S/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(\[.\]\s+)?/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const EMBED_ONLY = /^\s*!(\[\[[^\]]*\]\]|\[[^\]]*\]\([^)]*\))\s*$/;

export function parseBlocks(note: string): Block[] {
	const lines = note.split("\n");
	const lineStart: number[] = [];
	let off = 0;
	for (const l of lines) {
		lineStart.push(off);
		off += l.length + 1;
	}
	const blocks: Block[] = [];
	const blank = (l: string | undefined) => l === undefined || l.trim() === "";
	const other = (start: number, end: number) =>
		blocks.push({ kind: "other", start, end, raw: lines.slice(start, end + 1).join("\n") });
	let i = 0;

	// Frontmatter is metadata, not reading text.
	if (lines[0]?.trim() === "---") {
		const end = lines.findIndex((l, k) => k > 0 && (l.trim() === "---" || l.trim() === "..."));
		if (end > 0) i = end + 1;
	}

	while (i < lines.length) {
		const line = lines[i];
		if (blank(line)) {
			i++;
			continue;
		}

		const fence = FENCE.exec(line);
		if (fence) {
			const marker = fence[1];
			let j = i + 1;
			while (j < lines.length) {
				const close = FENCE.exec(lines[j]);
				if (close && close[1][0] === marker[0] && close[1].length >= marker.length) break;
				j++;
			}
			j = Math.min(j, lines.length - 1);
			other(i, j);
			i = j + 1;
			continue;
		}

		if (/^\s*\$\$/.test(line) && !/^\s*\$\$.+\$\$\s*$/.test(line)) {
			let j = i + 1;
			while (j < lines.length && !/\$\$\s*$/.test(lines[j])) j++;
			j = Math.min(j, lines.length - 1);
			other(i, j);
			i = j + 1;
			continue;
		}

		if (/^\s*%%/.test(line)) {
			let j = i;
			if (!/%%.*%%/.test(line)) {
				j = i + 1;
				while (j < lines.length && !lines[j].includes("%%")) j++;
				j = Math.min(j, lines.length - 1);
			}
			other(i, j);
			i = j + 1;
			continue;
		}

		const heading = HEADING.exec(line);
		if (heading) {
			blocks.push({ kind: "heading", start: i, end: i, level: heading[1].length, raw: line });
			i++;
			continue;
		}

		if (HR.test(line) || EMBED_ONLY.test(line)) {
			other(i, i);
			i++;
			continue;
		}

		// Tables, HTML blocks: shown as they are, only at full text.
		if (/^\s*\|/.test(line) || /^\s*</.test(line)) {
			let j = i;
			while (j < lines.length && !blank(lines[j])) j++;
			other(i, j - 1);
			i = j;
			continue;
		}

		if (/^\s*>/.test(line)) {
			let j = i;
			while (j < lines.length && /^\s*>/.test(lines[j])) j++;
			if (/^\s*>\s*\[!/.test(line)) {
				other(i, j - 1); // callout
			} else {
				const parts: { text: string; from: number }[] = [];
				for (let k = i; k < j; k++) {
					const prefix = /^\s*>\s?/.exec(lines[k])![0].length;
					const text = lines[k].slice(prefix);
					if (text.trim() !== "") parts.push({ text, from: lineStart[k] + prefix });
				}
				if (parts.length > 0) blocks.push({ kind: "para", start: i, end: j - 1, quote: true, unit: unitFromPieces(parts) });
			}
			i = j;
			continue;
		}

		if (LIST_ITEM.test(line)) {
			const items: { width: number; marker: string; parts: { text: string; from: number }[] }[] = [];
			let j = i;
			while (j < lines.length && !blank(lines[j])) {
				const item = LIST_ITEM.exec(lines[j]);
				if (item) {
					const width = item[1].replace(/\t/g, "    ").length;
					const box = item[3] ? (item[3].trim() === "[ ]" ? "☐" : "☑") : "";
					const from = lineStart[j] + item[0].length;
					items.push({ width, marker: box || item[2], parts: [{ text: lines[j].slice(item[0].length), from }] });
				} else if (items.length > 0) {
					const lead = lines[j].length - lines[j].trimStart().length;
					items[items.length - 1].parts.push({ text: lines[j].trim(), from: lineStart[j] + lead });
				}
				j++;
			}
			const widths = [...new Set(items.map((it) => it.width))].sort((a, b) => a - b);
			blocks.push({
				kind: "list",
				start: i,
				end: j - 1,
				items: items.map((it) => ({
					depth: widths.indexOf(it.width),
					marker: /^\d/.test(it.marker) || it.marker === "☐" || it.marker === "☑" ? it.marker : "•",
					unit: { ...unitFromPieces(it.parts), list: true },
				})),
			});
			i = j;
			continue;
		}

		// Plain paragraph: runs until a blank line or something that starts a new block.
		let j = i + 1;
		while (
			j < lines.length &&
			!blank(lines[j]) &&
			!HEADING.test(lines[j]) &&
			!FENCE.test(lines[j]) &&
			!LIST_ITEM.test(lines[j]) &&
			!/^\s*>/.test(lines[j])
		)
			j++;
		const parts = [];
		for (let k = i; k < j; k++) parts.push({ text: lines[k], from: lineStart[k] });
		blocks.push({ kind: "para", start: i, end: j - 1, quote: false, unit: unitFromPieces(parts) });
		i = j;
	}
	return blocks;
}

/** All units of the note, in reading order. */
export function unitsOf(blocks: Block[]): Unit[] {
	const out: Unit[] = [];
	for (const b of blocks) {
		if (b.kind === "para") out.push(b.unit);
		else if (b.kind === "list") for (const it of b.items) out.push(it.unit);
	}
	return out;
}
