# More Tools

A growing set of small writing tools for [Obsidian](https://obsidian.md). Works on desktop, iOS and Android.

## Add spaces between Chinese and English

Inserts a space between Chinese (or Japanese) characters and English letters or numbers:

> 我用Obsidian写了3篇笔记 → 我用 Obsidian 写了 3 篇笔记

- Runs on the whole note, or only on the selected lines.
- Leaves code, math, links, embeds, tags, URLs, HTML, comments and frontmatter untouched.
- One undo reverts it.

Run it from the command palette, the editor's right-click / long-press menu, or add it to the mobile toolbar (Settings → Mobile → Manage toolbar options).

## 中英文之间加空格

在中文与英文、数字之间自动加空格：「我用Obsidian写了3篇笔记」→「我用 Obsidian 写了 3 篇笔记」。

- 有选中内容时只处理选中的行，否则处理整篇笔记。
- 不会改动代码、公式、链接、嵌入、标签、网址、HTML、注释和 frontmatter。
- 撤销一次即可还原。

可从命令面板、编辑器右键（手机上长按）菜单运行，手机上也可以把它加到工具栏：设置 → 移动端 → 管理工具栏选项。

## Install manually

Copy `main.js` and `manifest.json` from the latest [release](https://github.com/luoluoVault/More-tools/releases) into `<vault>/.obsidian/plugins/more-tools/`, then enable **More Tools** in Settings → Community plugins.

## Development

```bash
npm install
npm test
npm run build
```
