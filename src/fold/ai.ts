// Asks an OpenAI-compatible model (DeepSeek by default) which sentences of each
// paragraph carry it. The model only answers with sentence numbers, so every word
// shown at a folded level is the author's own.

import type { Unit } from "./blocks";

/** The picks for one unit: key sentences (1–3) and the single core sentence among them. */
export interface Pick {
	key: number[];
	core: number;
}

export interface AiConfig {
	baseUrl: string;
	apiKey: string;
	model: string;
}

/** Sends a chat request and returns the reply text. Injected so the logic can be tested. */
export type ChatFn = (config: AiConfig, system: string, user: string) => Promise<string>;

const SYSTEM = `你是阅读助手。用户给你一篇文章里的若干段落，每段的句子都已编号。
你的任务是从原文里挑句子，不改写、不概括、不补充。

对每一段：
- key：挑 1 到 3 句。只读这几句，就能知道这段在说什么、为什么。优先选作者的论点、结论、关键事实或理由，略过铺垫、举例的细节和过渡。
- core：从 key 里再挑出最核心的 1 句。

只输出 JSON，格式：{"段号": {"key": [句号, ...], "core": 句号}, ...}
必须覆盖用户给出的每一个段号，句号用给出的数字。`;

/** Units that need the model: those with more than one sentence and no cached pick. */
export function needsAi(unit: Unit): boolean {
	return unit.sentences.length > 1;
}

/** A unit with a single sentence needs no model: that sentence is the whole point. */
export function trivialPick(unit: Unit): Pick | null {
	return unit.sentences.length <= 1 ? { key: [0], core: 0 } : null;
}

/** Groups units into requests of bounded size. */
export function chunkUnits(units: Unit[], maxChars = 6000, maxUnits = 40): Unit[][] {
	const chunks: Unit[][] = [];
	let cur: Unit[] = [];
	let size = 0;
	for (const u of units) {
		if (cur.length > 0 && (size + u.text.length > maxChars || cur.length >= maxUnits)) {
			chunks.push(cur);
			cur = [];
			size = 0;
		}
		cur.push(u);
		size += u.text.length;
	}
	if (cur.length > 0) chunks.push(cur);
	return chunks;
}

export function buildPrompt(title: string, units: Unit[]): string {
	const parts = [`文章标题：${title}`, ""];
	units.forEach((u, p) => {
		parts.push(`P${p}`);
		u.sentences.forEach((s, k) => parts.push(`[${k}] ${s.trim().replace(/\s*\n\s*/g, " ")}`));
		parts.push("");
	});
	return parts.join("\n");
}

/** Reads the model's reply; picks that are missing or malformed are left out. */
export function parseReply(reply: string, units: Unit[]): Map<string, Pick> {
	const out = new Map<string, Pick>();
	const json = reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1);
	let data: unknown;
	try {
		data = JSON.parse(json);
	} catch {
		return out;
	}
	if (typeof data !== "object" || data === null) return out;

	units.forEach((u, p) => {
		const entry = (data as Record<string, unknown>)[`P${p}`] ?? (data as Record<string, unknown>)[String(p)];
		if (typeof entry !== "object" || entry === null) return;
		const n = u.sentences.length;
		const valid = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < n;
		const rawKey = (entry as { key?: unknown }).key;
		const key = [...new Set(Array.isArray(rawKey) ? rawKey.filter(valid) : [])].sort((a, b) => a - b).slice(0, 3);
		const rawCore = (entry as { core?: unknown }).core;
		if (key.length === 0) {
			if (!valid(rawCore)) return;
			key.push(rawCore);
		}
		const core = valid(rawCore) && key.includes(rawCore) ? rawCore : key[0];
		out.set(u.hash, { key, core });
	});
	return out;
}

/**
 * Gets picks for all `units`, a few requests at a time.
 * `onPicks` is called after each request with what it returned.
 * Resolves to the number of units the model did not answer for.
 */
export async function pickSentences(
	chat: ChatFn,
	config: AiConfig,
	title: string,
	units: Unit[],
	onPicks: (picks: Map<string, Pick>) => void,
	concurrency = 3,
): Promise<{ missing: number; error?: string }> {
	const chunks = chunkUnits(units);
	let missing = 0;
	let error: string | undefined;
	let next = 0;

	const worker = async () => {
		while (next < chunks.length) {
			const chunk = chunks[next++];
			try {
				const picks = parseReply(await chat(config, SYSTEM, buildPrompt(title, chunk)), chunk);
				missing += chunk.length - picks.size;
				if (picks.size > 0) onPicks(picks);
			} catch (e) {
				missing += chunk.length;
				error = e instanceof Error ? e.message : String(e);
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, worker));
	return { missing, error };
}
