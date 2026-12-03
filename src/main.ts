import { Editor, EditorChange, Menu, Plugin } from "obsidian";
import { spaceLines } from "./spacing";

// Obsidian stores its interface language in localStorage ("zh", "zh-TW", "en", ...).
const lang = window.localStorage.getItem("language") ?? "en";
const SPACING_NAME =
	lang === "zh" ? "中英文之间加空格" : lang === "zh-TW" ? "中英文之間加空格" : "Add spaces between Chinese and English";

export default class MoreToolsPlugin extends Plugin {
	async onload() {
		this.addCommand({
			id: "add-cjk-spacing",
			name: SPACING_NAME,
			icon: "space",
			editorCallback: (editor) => this.addSpacing(editor),
		});

		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu: Menu, editor: Editor) => {
				menu.addItem((item) =>
					item
						.setTitle(SPACING_NAME)
						.setIcon("space")
						.onClick(() => this.addSpacing(editor)),
				);
			}),
		);
	}

	/** Spaces the selected lines, or the whole note when nothing is selected. Undo reverts it in one step. */
	private addSpacing(editor: Editor) {
		const lines = editor.getValue().split("\n");
		const spaced = spaceLines(lines);

		let from = 0;
		let to = lines.length - 1;
		if (editor.somethingSelected()) {
			const sel = editor.listSelections();
			from = Math.min(...sel.map((s) => Math.min(s.anchor.line, s.head.line)));
			to = Math.max(...sel.map((s) => Math.max(s.anchor.line, s.head.line)));
		}

		const changes: EditorChange[] = [];
		for (let i = from; i <= to; i++) {
			if (spaced[i] !== lines[i]) {
				changes.push({
					from: { line: i, ch: 0 },
					to: { line: i, ch: lines[i].length },
					text: spaced[i],
				});
			}
		}
		if (changes.length > 0) editor.transaction({ changes });
	}
}
