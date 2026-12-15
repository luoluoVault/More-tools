# More Tools

A growing set of small writing tools for [Obsidian](https://obsidian.md). Works on desktop, iOS and Android.

## Psyche 排版

Notes take the typography of psyche.co articles, measured from the site: on phones 17px serif text on 30px lines, headings 25px, title 40px; on desktop 19px on 34px lines, headings 32px, title 56px. 24px between paragraphs, 16px between list items, 48px above and 32px below headings, text #443D3D on #F4F1EA, headings in deep red. Chinese uses the system serif (Songti / Noto Serif CJK), as psyche.co does. Editing (live preview) and reading view lay the text out the same, so switching between them does not move it: runs of blank lines and blank lines at the top collapse as in reading view, and both views reserve scrollbar space alike. The core styles hold even under a theme or CSS snippet. Turn it off in Settings → More Tools.

## 更好的页面

Merged in from the bounce-scroll plugin, on by default (Settings → More Tools → 更好的页面):

- On phones: iOS-style bounce at the edges of every scrolling list and note; swipe a file right to pin it to the top of its folder (it slides up on a spring as the others make way), left for 更多 / 删除 (a deleted row slides off and closes up); liquid-glass floating buttons and navigation bar; menus from the top and bottom buttons grow out of the button as liquid glass and shrink back into it; frosted bottom sheets; a line under the note title with the time it was changed, its length and its folder (tap the folder to move the note); folder cards with note counts, long folders showing the first 8 notes; folders open and close like an iOS list: the contents unroll from under the folder and the rows below move with its edge (and roll back up when closed); the file list switcher and a settings button moved to the top and bottom of the sidebar; tap the header to scroll to the top; a thin scrollbar that shows only while scrolling; the navigation bar ignores taps on its blank space.
- Everywhere: the caret glides to where it goes instead of jumping (also while an input method composes), and text you type fades in over a quarter of a second (both after the DeepSeek Harness theme [dsh-claude-style](https://github.com/Nwflower/dsh-claude-style), MIT); tables, checkboxes, quotes, callouts, code, tags, highlights and properties restyled; frosted menus and command palette on desktop; 「挑几段发给 AI」 (in the file menu and the command palette) picks sections by heading and copies them, and the editor menu copies the section the cursor is in.
- Spring motion, after the feel of FlClash's [prism_ui](https://github.com/chen08209/prism_ui) (its own code is not used): buttons swell a little under your finger and spring back with a small bounce when you let go; a swiped file row carries the speed of your finger and settles like a spring; the settings rows and menus that close back into their button use the same springs. Windows opened from a button (settings, the command palette, pickers) grow out of that button and shrink back into it when closed; folders unroll on a spring; bottom sheets and the side drawers slide in on a spring when Obsidian animates them. The springs are worked out once at start, so they cost nothing while you type, and they are off when the system asks for reduced motion.
- Fonts: put .ttf / .otf / .woff files in `.obsidian/plugins/more-tools/fonts/` (fonts still in the old plugin's folder are used until then).
- 「体检」 checks which parts of Obsidian's interface the effects rely on; it runs once by itself after Obsidian updates.

With Psyche 排版 also on, Psyche decides the type and spacing, quotes become a grey card in both views, and editing and reading view still lay text out the same. Pins carry over from bounce-scroll, which More Tools turns off on first start since it now does the same work.

## 专注写作

The focus button at the top right of every note (or 「专注写作」 in the command palette) hides the bars, buttons and side panels; only the paragraph you are writing stays bright, the rest fade back, and the text fades out at the top and bottom of the page. Tap 完成 in the corner, or press Esc, to come back. The keyboard toolbar stays.

The settings page is laid out like iPhone Settings, and each typing switch has a small moving sample that changes when you flip it.

## 段落菜单

After Craft and Notion: on a phone, long-press the left edge of the page beside a paragraph (a thin bar there marks the paragraph the cursor is in) for a menu to turn it into to-dos, copy it, move it to another note, move it up or down, select it or delete it. Long-pressing the text itself still selects words. The same menu is in the editor menu and the command palette (「段落菜单」), so it can also go on the toolbar above the keyboard.

## 折叠阅读

Fold a note right in the editor: read and edit in the same place. Tap the layers icon at the top of a note (or run 「折叠阅读：开 / 关」); a small bar appears above the note:

| Level | Shows |
|---|---|
| 原文 | the whole note |
| 关键句 | about a third of the sentences of each paragraph and list item, word for word |
| 骨架 | the article's main line: only the paragraphs that carry it, one sentence each; examples, set-up and asides fold away whole, and a list item that opens with a bold label keeps just the label |

The model (DeepSeek by default) only answers with sentence numbers and which paragraphs carry the main line, so every word shown is the author's. Without an API key the note stays as it is and the bar says so. Picks are cached: a note costs one request the first time and none after; an edited paragraph is asked again a few seconds after you stop typing.

- Click into a folded paragraph to open it: the sentences that were not picked show faintly, and you can edit anything.
- Switch levels with the bar, Ctrl/⌘ + scroll, a two-finger pinch, or the 「折叠到…」 commands (bindable to hotkeys).
- Nothing jumps: when text is hidden or shown (a level change, clicking into a paragraph, the AI's picks arriving, 自测) the lines glide to their new place on a spring and an opened paragraph unrolls downwards; the level pill slides between levels and the bar slides in.
- Each note remembers whether it was folded and at which level.
- 自测 (at 骨架): the main-line paragraphs show in full; think of the point, then click into the paragraph to see which sentence was picked.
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
