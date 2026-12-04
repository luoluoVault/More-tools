import { test } from "node:test";
import assert from "node:assert/strict";
import { makeUnit, parseBlocks, splitSentences, unitsOf } from "../src/fold/blocks.ts";
import { buildPrompt, chunkUnits, parseReply, pickSentences } from "../src/fold/ai.ts";

test("splits Chinese sentences and keeps every character", () => {
	const t = "习惯不是靠意志。它靠环境！你信吗？“当然。”最后一句";
	const s = splitSentences(t);
	assert.deepEqual(s, ["习惯不是靠意志。", "它靠环境！", "你信吗？", "“当然。”", "最后一句"]);
	assert.equal(s.join(""), t);
});

test("splits English sentences but not inside code, links or decimals", () => {
	const t = "Read `a. B` first. Then see [x. Y](u) now. Pi is 3.14 here.";
	const s = splitSentences(t);
	assert.deepEqual(s, ["Read `a. B` first. ", "Then see [x. Y](u) now. ", "Pi is 3.14 here."]);
});

test("keeps closing marks and line breaks with the sentence", () => {
	assert.deepEqual(splitSentences("**重点。**然后……接着！？\n下一行"), ["**重点。**", "然后……", "接着！？\n", "下一行"]);
	assert.deepEqual(splitSentences("没有标点"), ["没有标点"]);
});

test("parses headings, paragraphs, quotes, lists and other blocks", () => {
	const note = [
		"---",
		"tags: [a]",
		"---",
		"# 标题",
		"第一段。第二句。",
		"",
		"> 引用一句。引用二句。",
		"",
		"> [!note] 提示",
		"> 内容",
		"",
		"- 条目一。补充。",
		"\t- 子条目",
		"1. 有序",
		"- [x] 已完成",
		"",
		"```",
		"代码。",
		"```",
		"| a | b |",
		"",
		"![[图.png]]",
		"---",
		"## 小节",
		"尾段",
	].join("\n");
	const blocks = parseBlocks(note);
	assert.deepEqual(
		blocks.map((b) => b.kind),
		["heading", "para", "para", "other", "list", "other", "other", "other", "other", "heading", "para"],
	);
	const list = blocks[4];
	assert.ok(list.kind === "list");
	assert.deepEqual(
		list.items.map((it) => [it.depth, it.marker, it.unit.text]),
		[
			[0, "•", "条目一。补充。"],
			[1, "•", "子条目"],
			[0, "1.", "有序"],
			[0, "☑", "已完成"],
		],
	);
	const quote = blocks[2];
	assert.ok(quote.kind === "para" && quote.quote && quote.unit.text === "引用一句。引用二句。");
	assert.equal(unitsOf(blocks).length, 7);
});

test("same text gives the same hash, different text a different one", () => {
	assert.equal(makeUnit("甲。乙。").hash, makeUnit("甲。乙。").hash);
	assert.notEqual(makeUnit("甲。乙。").hash, makeUnit("甲。丙。").hash);
});

test("prompt numbers paragraphs and sentences", () => {
	const p = buildPrompt("书", [makeUnit("一句。两句。")]);
	assert.match(p, /P0\n\[0\] 一句。\n\[1\] 两句。/);
});

test("reply parsing keeps only valid sentence numbers", () => {
	const units = [makeUnit("a。b。c。d。e。"), makeUnit("x。y。"), makeUnit("m。n。"), makeUnit("p。q。")];
	const reply = '好的：```json\n{"P0":{"key":[4,1,1,9,0,2],"core":2},"P1":{"key":[],"core":1},"P2":{"key":"x"},"3":{"key":[1],"core":0}}```';
	const picks = parseReply(reply, units);
	// Five sentences: at most two key ones, and the core is always among them.
	assert.deepEqual(picks.get(units[0].hash), { key: [0, 2], core: 2, spine: false });
	assert.deepEqual(picks.get(units[1].hash), { key: [1], core: 1, spine: false });
	assert.equal(picks.has(units[2].hash), false);
	assert.deepEqual(picks.get(units[3].hash), { key: [0], core: 0, spine: false });
	assert.equal(parseReply("not json", units).size, 0);
});

test("chunks respect size limits", () => {
	const units = Array.from({ length: 5 }, (_, i) => makeUnit("字".repeat(30) + i));
	assert.deepEqual(chunkUnits(units, 70).map((c) => c.length), [2, 2, 1]);
	assert.deepEqual(chunkUnits(units, 10000, 2).map((c) => c.length), [2, 2, 1]);
});

test("pickSentences reports failures and missing answers", async () => {
	const units = Array.from({ length: 3 }, (_, i) => makeUnit(`第${i}段。第二句。`));
	let call = 0;
	const got = new Map();
	const result = await pickSentences(
		async (_c, _s, user) => {
			call++;
			if (user.includes("第2段")) throw new Error("HTTP 401");
			return '{"P0":{"key":[1],"core":1}}';
		},
		{ baseUrl: "", apiKey: "", model: "" },
		"t",
		units,
		(p) => p.forEach((v, k) => got.set(k, v)),
		1,
	);
	// Chunk sizes are large, so all three units go in one request that fails.
	assert.equal(call, 1);
	assert.equal(result.missing, 3);
	assert.equal(result.error, "HTTP 401");
	assert.equal(got.size, 0);
});

test("units know where their text sits in the note", async () => {
	const { docOffset, docRanges, sentenceStarts } = await import("../src/fold/blocks.ts");
	const note = "# 标题\n\n> 第一句。\n> 第二句。\n\n- 条目甲。条目乙。\n  续行丙。\n\n普通段。第二句。";
	const blocks = parseBlocks(note);
	const [quote, list, para] = unitsOf(blocks);
	// Every sentence maps back to the exact text in the note.
	for (const u of [quote, list, para]) {
		const st = sentenceStarts(u);
		u.sentences.forEach((s, k) => {
			const got = docRanges(u, st[k], st[k + 1]).map(([a, b]) => note.slice(a, b)).join("\n");
			assert.equal(got, s.replace(/\n$/, ""));
		});
	}
	// Hiding the second quote line swallows the line break and the "> " before it.
	const st = sentenceStarts(quote);
	assert.equal(note.slice(docOffset(quote, st[1], false), docOffset(quote, st[2], true)), "\n> 第二句。");
	assert.equal(note.slice(docOffset(list, sentenceStarts(list)[2], false), docOffset(list, list.text.length, true)), "\n  续行丙。");
	assert.deepEqual(blocks.map((b) => [b.kind, b.start, b.end]), [["heading", 0, 0], ["para", 2, 3], ["list", 5, 6], ["para", 8, 8]]);
});

test("reply parsing reads the main line, and one-sentence units need only that", () => {
	const units = [makeUnit("只有一句。"), makeUnit("甲。乙。丙。丁。")];
	const picks = parseReply('{"P0":{"spine":true},"P1":{"key":[0,1,3],"core":3,"spine":true}}', units);
	assert.deepEqual(picks.get(units[0].hash), { key: [0], core: 0, spine: true });
	assert.deepEqual(picks.get(units[1].hash), { key: [0, 3], core: 3, spine: true });
});

test("prompt marks list items", () => {
	const [, list] = unitsOf(parseBlocks("段落。\n\n- 条目。"));
	assert.match(buildPrompt("t", [list]), /P0（列表的一条）/);
});
