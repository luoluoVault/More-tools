# More Tools

A growing set of small writing tools for [Obsidian](https://obsidian.md). Works on desktop, iOS and Android.

## 阅读和编辑用同一个视图

Obsidian has two views of a note, editing and reading, and the layout jumps when you switch. With this on (the default), every note opens in live preview, which already renders as you write, and the reading view is switched off: its button is hidden and a note that opens in reading view turns to live preview. Turn it off in Settings → More Tools to get Obsidian's original setup back.

## Psyche 排版

Notes take the typography of psyche.co articles, measured from the site: on phones 17px serif text on 30px lines, headings 25px, title 40px; on desktop 19px on 34px lines, headings 32px, title 56px. 24px between paragraphs, 16px between list items, 48px above and 32px below headings, text #443D3D on #F4F1EA, headings in deep red. Chinese uses the system serif (Songti / Noto Serif CJK), as psyche.co does. Live preview and reading view are spaced the same, and the core styles hold even under a theme or CSS snippet. Turn it off in Settings → More Tools.

## 折叠阅读

Fold a note right in the editor: read and edit in the same place. Tap the layers icon at the top of a note (or run 「折叠阅读：开 / 关」); a small bar appears above the note:

| Level | Shows |
|---|---|
| 原文 | the whole note |
| 关键句 | 1–3 sentences of each paragraph, word for word |
| 骨架 | one sentence per paragraph, word for word |
| 标题 | headings only; click one to open the full text there |

The model (DeepSeek by default) only answers with sentence numbers, so every word shown is the author's. Picks are cached: a note costs one request the first time and none after; an edited paragraph is asked again a few seconds after you stop typing.

- Click into a folded paragraph to open it: the sentences that were not picked show faintly, and you can edit anything.
- Switch levels with the bar, Ctrl/⌘ + scroll, a two-finger pinch, or the 「折叠到…」 commands (bindable to hotkeys).
- Each note remembers whether it was folded and at which level.
- 自测 (at 骨架): paragraphs show in full; think of the point, then click into the paragraph to see which sentence was picked.
- Settings → More Tools: DeepSeek API key, model, endpoint.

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
