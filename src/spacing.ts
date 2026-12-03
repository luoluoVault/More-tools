// Adds a space between Chinese/Japanese characters and Latin letters or digits,
// e.g. "我用Obsidian写了3篇" -> "我用 Obsidian 写了 3 篇".
// Markdown syntax whose meaning would change (code, math, links, tags, URLs,
// HTML, frontmatter) is left untouched.

const CJK =
	"⺀-⻿⼀-⿟぀-ゟ゠-ヺー-ヿ" +
	"㄀-ㄯ㈀-㋿㐀-䶿一-鿿豈-﫿";

const CJK_THEN_ALNUM = new RegExp(`([${CJK}])([A-Za-z0-9])`, "g");
const ALNUM_THEN_CJK = new RegExp(`([A-Za-z0-9%])([${CJK}])`, "g");

// Inline pieces that must not be touched. Order matters: earlier alternatives win.
const PROTECTED_INLINE = new RegExp(
	[
		"(`+)[\\s\\S]*?\\1", // inline code
		"\\$\\$[\\s\\S]*?\\$\\$", // inline display math
		"\\$(?!\\s)[^$\\n]*?[^\\s$]\\$|\\$[^\\s$]\\$", // inline math
		"!?\\[\\[[^\\]\\n]*\\]\\]", // wikilinks and embeds
		"\\]\\([^)\\n]*\\)", // markdown link / image target
		"<[^>\\n]+>", // HTML tags and autolinks
		"[a-zA-Z][a-zA-Z0-9+.-]*://[^\\s<>()\\[\\]]+", // bare URLs
		"#[^\\s#!\"$%&'()*+,.:;<=>?@\\[\\]^`{|}~，。！？；：、（）【】《》“”‘’]+", // tags
		"%%[\\s\\S]*?%%", // Obsidian comments
	].join("|"),
	"g",
);

function spaceText(text: string): string {
	return text.replace(CJK_THEN_ALNUM, "$1 $2").replace(ALNUM_THEN_CJK, "$1 $2");
}

export function spaceLine(line: string): string {
	let out = "";
	let last = 0;
	PROTECTED_INLINE.lastIndex = 0;
	let m: RegExpExecArray | null;
	while ((m = PROTECTED_INLINE.exec(line)) !== null) {
		// "#" right after a letter, digit, "/" or "&" does not start a tag.
		if (m[0][0] === "#" && m.index > 0 && /[\w/&]/.test(line[m.index - 1])) {
			PROTECTED_INLINE.lastIndex = m.index + 1;
			continue;
		}
		out += spaceText(line.slice(last, m.index)) + m[0];
		last = m.index + m[0].length;
		if (m[0].length === 0) PROTECTED_INLINE.lastIndex++;
	}
	return out + spaceText(line.slice(last));
}

/**
 * Returns, for every line of the document, the spaced version of that line.
 * Lines inside frontmatter, fenced code blocks and math blocks are returned as is.
 */
export function spaceLines(lines: string[]): string[] {
	const result: string[] = [];
	let fence: string | null = null; // the opening ``` / ~~~ marker
	let inMath = false;
	let inFrontmatter = lines.length > 0 && lines[0].trim() === "---";

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];

		if (inFrontmatter) {
			result.push(line);
			if (i > 0 && (line.trim() === "---" || line.trim() === "...")) inFrontmatter = false;
			continue;
		}

		const fenceMatch = /^\s*(?:>\s*)*(`{3,}|~{3,})/.exec(line);
		if (fence !== null) {
			result.push(line);
			if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) {
				fence = null;
			}
			continue;
		}
		if (fenceMatch) {
			fence = fenceMatch[1];
			result.push(line);
			continue;
		}

		if (inMath) {
			result.push(line);
			if (/\$\$\s*$/.test(line)) inMath = false;
			continue;
		}
		const mathOpen = /^\s*(?:>\s*)*\$\$(.*)$/.exec(line);
		if (mathOpen) {
			if (!mathOpen[1].includes("$$")) inMath = true;
			result.push(line);
			continue;
		}

		result.push(spaceLine(line));
	}
	return result;
}

export function spaceDocument(text: string): string {
	return spaceLines(text.split("\n")).join("\n");
}
