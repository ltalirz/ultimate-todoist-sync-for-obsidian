import { App, Editor, MarkdownView, TFile } from 'obsidian';

import { getTaskId, parseTaskLine, type TaskLine } from '../data/taskLine';
import { computeLineRangeEdit } from './editorContentDiff';

export interface Note {
	path: string;
	/** Every task id mentioned in the note, synced or not. */
	ids: Set<string>;
	/** Lines linked to a Todoist task. The first one counts if an id is repeated. */
	tasks: Map<string, TaskLine>;
	/** Task lines without an id. */
	newLines: { index: number; text: string; task: TaskLine }[];
}

/** Reads and writes notes, through the editor for those that are open in one. */
export class Notes {
	/** Notes already read, with the state they were in. */
	private cache = new Map<string, { state: string; note: Note }>();

	constructor(
		private app: App,
		/** Called with a note's text before it is changed. */
		private backup: (path: string, text: string) => Promise<void>
	) {}

	/** Everything there is to sync in the vault. Only opens notes that have changed. */
	async scan(ignoredFolder: string): Promise<Note[]> {
		const files = this.app.vault.getMarkdownFiles().filter((file) => !file.path.startsWith(`${ignoredFolder}/`));
		const paths = new Set(files.map((file) => file.path));
		for (const path of this.cache.keys()) if (!paths.has(path)) this.cache.delete(path);
		return Promise.all(files.map((file) => this.load(file)));
	}

	async get(path: string): Promise<Note | undefined> {
		const file = this.file(path);
		return file && this.load(file);
	}

	exists(path: string): boolean {
		return this.file(path) !== undefined;
	}

	async read(path: string): Promise<string> {
		const view = this.openView(path);
		if (view) return view.editor.getValue();
		const file = this.file(path);
		if (!file) throw new Error(`No such note: ${path}`);
		return this.app.vault.read(file);
	}

	/** The line the user is on, if they are working in this note. */
	cursorLine(path: string): number | undefined {
		const editor = this.openView(path)?.editor;
		return editor?.hasFocus() ? editor.getCursor().line : undefined;
	}

	/**
	 * Replace one line, which may have moved since it was read.
	 * @returns false if it is no longer there as it was.
	 */
	async replaceLine(path: string, index: number, oldLine: string, newLine: string): Promise<boolean> {
		const text = await this.read(path);
		const lines = text.split('\n');
		const at = lines[index] === oldLine ? index : lines.indexOf(oldLine);
		if (at === -1) return false;
		lines[at] = newLine;
		await this.write(path, text, lines.join('\n'));
		return true;
	}

	/**
	 * Change the lines of linked tasks, all in one write.
	 * @param edits by task id; each gets the line as it is now
	 * @returns the ids found, with their new line
	 */
	async editTasks(path: string, edits: Map<string, (line: string) => string>): Promise<Map<string, string>> {
		const text = await this.read(path);
		const edited = new Map<string, string>();
		const lines = text.split('\n').map((line) => {
			const id = getTaskId(line);
			const edit = id === undefined || edited.has(id) ? undefined : edits.get(id);
			if (!edit) return line;
			const newLine = edit(line);
			edited.set(id!, newLine);
			return newLine;
		});
		await this.write(path, text, lines.join('\n'));
		return edited;
	}

	private file(path: string): TFile | undefined {
		const file = this.app.vault.getAbstractFileByPath(path);
		return file instanceof TFile ? file : undefined;
	}

	private openView(path: string): MarkdownView | undefined {
		for (const { view } of this.app.workspace.getLeavesOfType('markdown')) {
			if (view instanceof MarkdownView && view.file?.path === path) return view;
		}
		return undefined;
	}

	private async load(file: TFile): Promise<Note> {
		// An open note is ahead of its file, which Obsidian saves with a delay.
		const editor = this.openView(file.path)?.editor;
		if (editor) return parseNote(file.path, editor.getValue());

		const state = `${file.stat.mtime}:${file.stat.size}`;
		const cached = this.cache.get(file.path);
		if (cached?.state === state) return cached.note;
		const note = parseNote(file.path, await this.app.vault.cachedRead(file));
		this.cache.set(file.path, { state, note });
		return note;
	}

	private async write(path: string, oldText: string, newText: string): Promise<void> {
		if (newText === oldText) return;
		await this.backup(path, oldText);
		const editor = this.openView(path)?.editor;
		// Writing the file behind an open editor does not last: Obsidian saves the
		// editor's text over it.
		if (editor) return changeEditor(editor, oldText, newText);
		const file = this.file(path);
		if (!file) throw new Error(`No such note: ${path}`);
		await this.app.vault.process(file, (current) => {
			if (current !== oldText) throw new Error(`${path} changed while it was being updated`);
			return newText;
		});
	}
}

/** Change only the lines that differ, and keep the cursor where the user has it. */
function changeEditor(editor: Editor, oldText: string, newText: string): void {
	if (editor.getValue() !== oldText) throw new Error('The note changed while it was being updated');
	const edit = computeLineRangeEdit(oldText, newText);
	if (!edit) return;
	const cursor = editor.getCursor();
	const oldLine = editor.getLine(cursor.line);
	editor.replaceRange(edit.text, edit.from, edit.to);
	if (edit.to && cursor.line >= edit.from.line && cursor.line <= edit.to.line) {
		const newLine = editor.getLine(cursor.line);
		const unchanged = oldLine.slice(0, cursor.ch) === newLine.slice(0, cursor.ch);
		const ch = unchanged && cursor.ch < oldLine.length ? cursor.ch : newLine.length - (oldLine.length - cursor.ch);
		editor.setCursor({ line: cursor.line, ch: Math.max(0, ch) });
	}
}

function parseNote(path: string, text: string): Note {
	const note: Note = { path, ids: new Set(), tasks: new Map(), newLines: [] };
	text.split('\n').forEach((line, index) => {
		const id = getTaskId(line);
		const task = parseTaskLine(line);
		if (id) {
			note.ids.add(id);
			if (task?.tagged && !note.tasks.has(id)) note.tasks.set(id, task);
		} else if (task?.title) {
			note.newLines.push({ index, text: line, task });
		}
	});
	return note;
}
