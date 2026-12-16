# More Tools

A growing set of small writing tools for [Obsidian](https://obsidian.md). Works on desktop, iOS and Android.

## Psyche 排版

Notes take the typography of psyche.co articles, measured from the site: on phones 17px serif text on 30px lines, headings 25px, title 40px; on desktop 19px on 34px lines, headings 32px, title 56px. 24px between paragraphs, 16px between list items, 48px above and 32px below headings, text #443D3D on the same background as the rest of the app, headings in deep red. Chinese uses the system serif (Songti / Noto Serif CJK), as psyche.co does. Editing (live preview) and reading view lay the text out the same, so switching between them does not move it: runs of blank lines and blank lines at the top collapse as in reading view, and both views reserve scrollbar space alike. The core styles hold even under a theme or CSS snippet. Turn it off in Settings → More Tools.

## 更好的页面

Merged in from the bounce-scroll plugin, on by default (Settings → More Tools → 更好的页面):

- On phones: iOS-style bounce at the edges of every scrolling list and note; swipe a file right to pin it to the top of its folder (it slides up on a spring as the others make way), left for 更多 / 删除 (a deleted row slides off and closes up); liquid-glass floating buttons and navigation bar; menus from the top and bottom buttons grow out of the button as liquid glass and shrink back into it; frosted bottom sheets; a line under the note title with the time it was changed, its length and its folder (tap the folder to move the note); folder cards with note counts, long folders showing the first 8 notes; folders open and close like an iOS list: the contents unroll from under the folder and the rows below move with its edge (and roll back up when closed); the file list switcher and a settings button moved to the top and bottom of the sidebar; tap the header to scroll to the top; a thin scrollbar that shows only while scrolling; the navigation bar ignores taps on its blank space.
- Everywhere: the caret glides to where it goes instead of jumping (also while an input method composes), and text you type fades in over a quarter of a second (both after the DeepSeek Harness theme [dsh-claude-style](https://github.com/Nwflower/dsh-claude-style), MIT); tables, checkboxes, quotes, callouts, code, tags, highlights and properties restyled; frosted menus and command palette on desktop; 「挑几段发给 AI」 (in the file menu and the command palette) picks sections by heading and copies them, and the editor menu copies the section the cursor is in.
- iOS motion values (1.20): menus from the top and bottom bars open on iOS's menu spring and return into their button as one drop; long-press menus on phones grow out of the finger and shrink back toward it; settings pages push and pop on iOS's page spring; file rows grey after iOS's 150 ms hold; switches are 52 × 32 with a thumb that stretches mid-travel and lifts while held; sliders have a bar thumb with a gap either side; dialogs on iPad grow in from 1.2×; cards and menus get continuous corners where the browser supports `corner-shape`. The numbers are the ones [prism_ui](https://github.com/chen08209/prism_ui) (GPL-3.0) measured on iOS; only the values are used, none of its code.
- Fonts: put .ttf / .otf / .woff files in `.obsidian/plugins/more-tools/fonts/` (fonts still in the old plugin's folder are used until then).
- 「体检」 checks which parts of Obsidian's interface the effects rely on; it runs once by itself after Obsidian updates.

With Psyche 排版 also on, Psyche decides the type and spacing, quotes become a grey card in both views, and editing and reading view still lay text out the same. Pins carry over from bounce-scroll, which More Tools turns off on first start since it now does the same work.

## 段落菜单

After Craft and Notion: on a phone, long-press the left edge of the page beside a paragraph (a thin bar there marks the paragraph the cursor is in) for a menu to turn it into to-dos, copy it, move it to another note, move it up or down, select it or delete it. Long-pressing the text itself still selects words. The same menu is in the editor menu and the command palette (「段落菜单」), so it can also go on the toolbar above the keyboard.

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
