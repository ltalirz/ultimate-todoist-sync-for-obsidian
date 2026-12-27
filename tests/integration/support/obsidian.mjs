// The slice of the Obsidian API the plugin uses, backed by an in-memory vault.
//
// Vault I/O is counted, because "how much work does an idle sync do" is one of
// the things worth asserting on.

import { createUi } from './ui.mjs';

const basename = (path) => path.slice(path.lastIndexOf('/') + 1);

export class TAbstractFile {
	constructor(path) {
		this.path = path;
		this.name = basename(path);
	}
}
export class TFile extends TAbstractFile {
	constructor(path, mtime, size) {
		super(path);
		const dot = this.name.lastIndexOf('.');
		this.extension = dot === -1 ? '' : this.name.slice(dot + 1);
		this.basename = dot === -1 ? this.name : this.name.slice(0, dot);
		this.stat = { mtime, ctime: mtime, size };
	}
}
export class TFolder extends TAbstractFile {
	children = [];
}

class Events {
	#handlers = new Map();
	on(name, handler) {
		if (!this.#handlers.has(name)) this.#handlers.set(name, []);
		this.#handlers.get(name).push(handler);
		return { name, handler };
	}
	trigger(name, ...args) {
		for (const handler of this.#handlers.get(name) ?? []) handler(...args);
	}
}

export class FakeVault extends Events {
	configDir = '.obsidian';
	contents = new Map();
	files = new Map();
	folders = new Set();
	#clock = 1_750_000_000_000;
	counts = { reads: 0, writes: 0 };
	/** Paths written since the last resetCounts(), in order. */
	written = [];

	constructor(initial = {}) {
		super();
		for (const [path, text] of Object.entries(initial)) this.#put(path, text);
		this.adapter = {
			exists: async (path) =>
				this.contents.has(path) || this.folders.has(path) || [...this.contents.keys()].some((p) => p.startsWith(`${path}/`)),
			read: async (path) => {
				if (!this.contents.has(path)) throw new Error(`ENOENT: ${path}`);
				return this.contents.get(path);
			},
			write: async (path, text) => {
				this.written.push(path);
				this.#put(path, text);
			},
			remove: async (path) => this.#drop(path),
			rename: async (from, to) => {
				for (const [path, text] of [...this.contents]) {
					if (!path.startsWith(`${from}/`)) continue;
					this.#drop(path);
					this.#put(to + path.slice(from.length), text);
				}
			},
			rmdir: async (path) => void this.folders.delete(path),
			mkdir: async (path) => void this.folders.add(path),
			list: async (dir) => ({
				files: [...this.contents.keys()].filter((p) => p.startsWith(`${dir}/`)),
				folders: [...this.folders].filter((p) => p.startsWith(`${dir}/`)),
			}),
		};
	}
	#put(path, text) {
		this.contents.set(path, text);
		const existing = this.files.get(path);
		if (existing) Object.assign(existing.stat, { mtime: ++this.#clock, size: text.length });
		else this.files.set(path, new TFile(path, ++this.#clock, text.length));
	}
	#drop(path) {
		this.contents.delete(path);
		this.files.delete(path);
	}
	resetCounts() {
		this.counts = { reads: 0, writes: 0 };
		this.written = [];
	}
	getName() {
		return 'Test Vault';
	}
	// Obsidian does not index dot-folders such as .obsidian.
	getFiles() {
		return [...this.files.values()].filter((f) => !f.path.startsWith('.'));
	}
	getMarkdownFiles() {
		return this.getFiles().filter((f) => f.extension === 'md');
	}
	getAllLoadedFiles() {
		const folders = new Set(this.folders);
		for (const path of this.files.keys()) if (path.includes('/')) folders.add(path.slice(0, path.lastIndexOf('/')));
		return [...[...folders].map((path) => new TFolder(path)), ...this.files.values()];
	}
	getAbstractFileByPath(path) {
		return this.files.get(path) ?? (this.folders.has(path) ? new TFolder(path) : null);
	}
	async read(file) {
		if (!(file instanceof TFile)) throw new Error('vault.read needs a TFile');
		this.counts.reads++;
		return this.contents.get(file.path);
	}
	async cachedRead(file) {
		return this.read(file);
	}
	async modify(file, text) {
		if (!(file instanceof TFile)) throw new Error('vault.modify needs a TFile');
		this.counts.writes++;
		this.written.push(file.path);
		this.#put(file.path, text);
		this.trigger('modify', file);
	}
	async process(file, change) {
		await this.modify(file, change(this.contents.get(file.path)));
	}
	/** Something other than the plugin, such as Git or another device, changes a note. */
	changeOutside(path, text) {
		if (text === undefined) return this.#drop(path);
		this.#put(path, text);
		this.trigger('modify', this.files.get(path));
	}
	/** Rename a note as the user would. */
	rename(from, to) {
		const text = this.contents.get(from);
		this.#drop(from);
		this.#put(to, text);
		this.trigger('rename', this.files.get(to), from);
	}
	async delete(file) {
		this.#drop(file.path);
	}
}

/** The part of Obsidian's editor that the plugin and the tests use. */
export class FakeEditor {
	cursor = { line: 0, ch: 0 };
	focused = true;
	constructor(text) {
		this.text = text;
	}
	getValue() {
		return this.text;
	}
	getLine(n) {
		return this.text.split('\n')[n];
	}
	getCursor() {
		return { ...this.cursor };
	}
	setCursor(position) {
		this.#offset(position);
		this.cursor = { ...position };
	}
	hasFocus() {
		return this.focused;
	}
	replaceRange(text, from, to = from) {
		const [start, end, cursor] = [from, to, this.cursor].map((position) => this.#offset(position));
		this.text = this.text.slice(0, start) + text + this.text.slice(end);
		// As CodeMirror does: a cursor inside the replaced text ends up before it.
		if (cursor >= end && cursor > start) this.#moveTo(cursor + text.length - (end - start));
		else if (cursor > start) this.#moveTo(start);
	}
	/** Rejects positions outside the text, which would corrupt a real note. */
	#offset({ line, ch }) {
		const lines = this.text.split('\n');
		if (!(line in lines) || ch < 0 || ch > lines[line].length) throw new RangeError(`No such position: ${line}:${ch}`);
		return lines.slice(0, line).reduce((sum, l) => sum + l.length + 1, 0) + ch;
	}
	#moveTo(offset) {
		const before = this.text.slice(0, offset).split('\n');
		this.cursor = { line: before.length - 1, ch: before.at(-1).length };
	}
}

export class MarkdownView {
	constructor(file, text) {
		this.file = file;
		this.editor = new FakeEditor(text);
	}
}

export class FakeWorkspace extends Events {
	view = null;
	#ready = false;
	#onReady = [];
	onLayoutReady(callback) {
		if (this.#ready) callback();
		else this.#onReady.push(callback);
	}
	/** Obsidian calls these once every plugin has loaded and the UI is up. */
	finishStartup() {
		this.#ready = true;
		for (const callback of this.#onReady.splice(0)) callback();
	}
	getActiveViewOfType() {
		return this.view;
	}
	getLeavesOfType() {
		return this.view ? [{ view: this.view }] : [];
	}
}

export function createObsidianModule({ requestUrl }) {
	const notices = [];
	const domHandlers = [];
	const ui = createUi();

	class Notice {
		constructor(message) {
			this.message = message;
			notices.push(String(message));
		}
		setMessage(message) {
			this.message = message;
		}
		hide() {}
	}

	class Plugin {
		#intervals = [];
		constructor(app, manifest) {
			this.app = app;
			this.manifest = manifest;
		}
		addStatusBarItem() {
			return { setText() {} };
		}
		addSettingTab(tab) {
			ui.tab = tab;
		}
		addCommand(command) {
			ui.commands.push(command);
		}
		registerEvent() {}
		registerDomEvent(target, name, handler) {
			domHandlers.push({ name, handler });
		}
		registerInterval(id) {
			this.#intervals.push(id);
			return id;
		}
		stopIntervals() {
			for (const id of this.#intervals.splice(0)) clearInterval(id);
		}
	}

	return {
		module: {
			Notice,
			Plugin,
			TFile,
			TFolder,
			TAbstractFile,
			MarkdownView,
			...ui.classes,
			Platform: { isDesktopApp: true },
			requestUrl,
		},
		notices,
		ui,
		triggerDom: (name) => domHandlers.filter((h) => h.name === name).forEach((h) => h.handler({})),
	};
}
