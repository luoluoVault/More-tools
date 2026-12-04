// Asks an OpenAI-compatible model (DeepSeek by default) which sentences of each
// paragraph carry it. The model only answers with sentence numbers, so every word
// shown at a folded level is the author's own.

import type { Unit } from "./blocks";

/**
 * The picks for one unit: key sentences (about a third of them), the single core sentence
 * among them, and whether the unit is part of the article's main line (shown at 骨架).
 */
export interface Pick {
	key: number[];
	core: number;
	spine: boolean;
}

export interface AiConfig {
	baseUrl: string;
	apiKey: string;
	model: string;
}

/** Sends a chat request and returns the reply text. Injected so the logic can be tested. */
export type ChatFn = (config: AiConfig, system: string, user: string) => Promise<string>;

const SYSTEM = `你是阅读助手。用户给你一篇文章（或其中连续的一部分），按段编号，每段的句子也编了号；列表里的每一条算一段。
你只从原文里挑，不改写、不概括、不补充。

对每一段给出：
- key：这一段的关键句。只读这几句就能知道这段在说什么、为什么。要少：大约是这段句子数的三分之一，向上取整（1 到 3 句的段挑 1 句，4 到 6 句挑 2 句，以此类推）。优先选论点、结论、关键事实或理由，略过铺垫、举例细节和过渡。
- core：key 里最核心的 1 句。
- spine：true 或 false。把全文当作一个整体：只读 spine 为 true 的段落（每段只读 core），就能顺下来这篇文章的主线。只有撑起主线的段落给 true：中心论点、推理的每一步、结论。举例、铺垫、重复、补充说明、过渡都给 false。通常全文只有四分之一左右的段落是 true。同一组列表，如果它本身就是主线的一步，每一条都给 true，否则都给 false。

只输出 JSON，格式：{"P0": {"key": [句号, ...], "core": 句号, "spine": true}, ...}
必须覆盖用户给出的每一个段号，句号用给出的数字。`;

/** Groups units into requests of bounded size. */
export function chunkUnits(units: Unit[], maxChars = 8000, maxUnits = 80): Unit[][] {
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
		parts.push(u.list ? `P${p}（列表的一条）` : `P${p}`);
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
		const spine = (entry as { spine?: unknown }).spine === true;
		if (n <= 1) {
			out.set(u.hash, { key: [0], core: 0, spine });
			return;
		}
		const rawKey = (entry as { key?: unknown }).key;
		const most = Math.max(1, Math.ceil(n / 3));
		const key = [...new Set(Array.isArray(rawKey) ? rawKey.filter(valid) : [])].sort((a, b) => a - b).slice(0, most);
		const rawCore = (entry as { core?: unknown }).core;
		if (key.length === 0) {
			if (!valid(rawCore)) return;
			key.push(rawCore);
		}
		// The core sentence is always one of the key ones.
		if (valid(rawCore) && !key.includes(rawCore)) {
			if (key.length >= most) key.pop();
			key.push(rawCore);
			key.sort((a, b) => a - b);
		}
		const core = valid(rawCore) ? rawCore : key[0];
		out.set(u.hash, { key, core, spine });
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
