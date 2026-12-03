import { test } from "node:test";
import assert from "node:assert/strict";
import { spaceDocument, spaceLine } from "../src/spacing.ts";

test("adds spaces around Latin letters and digits", () => {
	assert.equal(spaceLine("我用Obsidian写了3篇笔记"), "我用 Obsidian 写了 3 篇笔记");
	assert.equal(spaceLine("有50%的人"), "有 50% 的人");
	assert.equal(spaceLine("日本語とEnglish"), "日本語と English");
});

test("is idempotent and leaves punctuation alone", () => {
	const once = spaceLine("今天学了React，明天学Vue。");
	assert.equal(once, "今天学了 React，明天学 Vue。");
	assert.equal(spaceLine(once), once);
	assert.equal(spaceLine("（English）"), "（English）");
});

test("keeps inline code, math, links, tags, urls and html untouched", () => {
	assert.equal(spaceLine("运行`npm安装`即可"), "运行`npm安装`即可");
	assert.equal(spaceLine("公式$a中b$里"), "公式$a中b$里");
	assert.equal(spaceLine("见[[笔记A]]和[文档](docs/中文a.md)"), "见[[笔记A]]和[文档](docs/中文a.md)");
	assert.equal(spaceLine("标签#读书abc和#中文1"), "标签#读书abc和#中文1");
	assert.equal(spaceLine("访问https://a.com/中文b页面"), "访问https://a.com/中文b页面");
	assert.equal(spaceLine("<span>中文a</span>"), "<span>中文 a</span>");
	assert.equal(spaceLine("注释%%中文a%%"), "注释%%中文a%%");
	assert.equal(spaceLine("[中文a](x)"), "[中文 a](x)");
});

test("skips frontmatter, fenced code and math blocks", () => {
	const doc = [
		"---",
		"title: 中文a",
		"---",
		"正文a",
		"```js",
		"const 中文a = 1",
		"```",
		"$$",
		"中文a",
		"$$",
		"> ~~~",
		"> 引用a中",
		"> ~~~",
		"结尾b",
	].join("\n");
	const expected = doc.replace("正文a", "正文 a").replace("结尾b", "结尾 b");
	assert.equal(spaceDocument(doc), expected);
});

test("a heading is still spaced", () => {
	assert.equal(spaceLine("# 第1章"), "# 第 1 章");
});

test("spaces right up to a tag", () => {
	assert.equal(spaceLine("读a#标签"), "读 a#标签");
	assert.equal(spaceLine("#标签 和abc"), "#标签 和 abc");
});

test("a # inside a word is not a tag", () => {
	assert.equal(spaceLine("用a#b写"), "用 a#b 写");
});
