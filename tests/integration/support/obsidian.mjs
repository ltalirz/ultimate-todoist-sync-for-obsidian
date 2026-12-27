// The slice of the Obsidian API the plugin uses, backed by an in-memory vault.
//
// Vault I/O is counted, because "how much work does an idle sync do" is one of
// the things worth asserting on.

const basename = (path) => path.slice(path.lastIndexOf('/') + 1);

export class TAbstractFile {
	constructor(path) {
		this.path = path;
		this.name = basename(path);
	}
}
export class TFile extends TAbstractFile {
	constructor(path, mtime = Date.now()) {
		super(path);
		const dot = this.name.lastIndexOf('.');
		this.extension = dot === -1 ? '' : this.name.slice(dot + 1);
		this.basename = dot === -1 ? this.name : this.name.slice(0, dot);
		this.stat = { mtime, ctime: mtime, size: 0 };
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
	counts = { reads: 0, writes: 0 };
	/** Paths written since the last resetCounts(), in order. */
	written = [];

	constructor(initial = {}) {
		super();
		for (const [path, text] of Object.entries(initial)) this.#put(path, text);
		this.adapter = {
			exists: async (path) => this.contents.has(path) || this.folders.has(path),
			read: async (path) => {
				if (!this.contents.has(path)) throw new Error(`ENOENT: ${path}`);
				return this.contents.get(path);
			},
			write: async (path, text) => {
				this.written.push(path);
				this.#put(path, text);
			},
			remove: async (path) => this.#drop(path),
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
		if (existing) existing.stat.mtime = Date.now();
		else this.files.set(path, new TFile(path));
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
		return [...this.getFiles(), ...[...this.folders].map((p) => new TFolder(p))];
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
	async delete(file) {
		this.#drop(file.path);
	}
}

export class FakeWorkspace extends Events {
	#ready = false;
	#onReady = [];
	activeEditor = null;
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
		return null;
	}
	getActiveFile() {
		return null;
	}
	getLeavesOfType() {
		return [];
	}
	getLeaf() {
		return { openFile: async () => {} };
	}
}

export function createObsidianModule({ requestUrl }) {
	const notices = [];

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
		get #dataPath() {
			return `${this.manifest.dir}/data.json`;
		}
		async loadData() {
			const { adapter } = this.app.vault;
			if (!(await adapter.exists(this.#dataPath))) return null;
			return JSON.parse(await adapter.read(this.#dataPath));
		}
		async saveData(data) {
			await this.app.vault.adapter.write(this.#dataPath, JSON.stringify(data));
		}
		addStatusBarItem() {
			return { setText() {} };
		}
		addSettingTab() {}
		addCommand() {}
		registerEvent() {}
		registerDomEvent() {}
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
			MarkdownView: class MarkdownView {},
			Modal: class Modal {},
			PluginSettingTab: class PluginSettingTab {},
			Setting: class Setting {},
			MarkdownRenderer: {},
			requestUrl,
		},
		notices,
	};
}
