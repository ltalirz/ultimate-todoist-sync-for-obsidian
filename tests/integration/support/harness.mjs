// Boots the real, bundled plugin against an in-memory vault and a fake Todoist.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { createObsidianModule, FakeVault, FakeWorkspace, MarkdownView } from './obsidian.mjs';
import { FakeTodoist } from './fakeTodoist.mjs';

const nodeRequire = createRequire(import.meta.url);
const bundle = readFileSync(new URL('../../.build/plugin.cjs', import.meta.url), 'utf8');
const PLUGIN_DIR = '.obsidian/plugins/ultimate-todoist-sync';
export const DATA = `${PLUGIN_DIR}/data.json`;

globalThis.window ??= globalThis;
globalThis.document ??= {};

export const taskLine = (title, id, { done = false } = {}) =>
	`- [${done ? 'x' : ' '}] ${title} [link](todoist://task?id=${id}) #todoist %%[todoist_id:: ${id}]%%`;

/**
 * @param notes     path -> markdown
 * @param settings  overrides for data.json; `mapped` links every todoist_id found
 *                  in the notes, as after a normal sync
 */
export function createWorld({ notes = {}, settings = {}, mapped = true, todoist = new FakeTodoist() } = {}) {
	const vault = new FakeVault(notes);
	const workspace = new FakeWorkspace();
	const { module: obsidian, notices, ui, triggerDom } = createObsidianModule({ requestUrl: todoist.handle });

	const taskFileMapping = {};
	if (mapped) {
		for (const [filePath, text] of Object.entries(notes)) {
			for (const [, id] of text.matchAll(/todoist_id:: ?(\w+)/g)) taskFileMapping[id] = { filePath };
		}
	}
	vault.contents.set(DATA, JSON.stringify({
		initialized: true,
		todoistAPIToken: 'fake-token',
		schemaVersion: 2,
		primaryDeviceId: 'device-under-test',
		taskFileMapping,
		...settings,
	}));
	vault.contents.set(`${PLUGIN_DIR}/device-id`, 'device-under-test');

	const pluginModule = { exports: {} };
	new Function('require', 'module', 'exports', bundle)(
		(id) => (id === 'obsidian' ? obsidian : nodeRequire(id)),
		pluginModule,
		pluginModule.exports
	);
	const PluginClass = pluginModule.exports.default;
	const plugin = new PluginClass({ vault, workspace, fileManager: {} }, { dir: PLUGIN_DIR, version: 'test' });

	return {
		plugin,
		vault,
		workspace,
		todoist,
		notices,
		ui,
		obsidian,
		note: (path) => vault.contents.get(path),
		/** Load the plugin and let everything it deferred past startup finish. */
		async start() {
			await plugin.onload();
			workspace.finishStartup();
			await plugin.startupComplete;
		},
		sync: () => plugin.sync.run(),
		/** Change a note other than in the editor, and wait for that to be synced. */
		async change(path, text) {
			vault.changeOutside(path, text);
			await plugin.sync.run();
		},
		link: (id) => plugin.settings.taskFileMapping[id],
		/** Open a note, to type in it as a user would. */
		open: (path) => openEditor({ path, vault, workspace, plugin, triggerDom }),
		async stop() {
			plugin.stopIntervals();
			await plugin.onunload();
		},
	};
}

/** Short enough for tests, long enough to type within. */
const TYPING_PAUSE_MS = 40;

function openEditor({ path, vault, workspace, plugin, triggerDom }) {
	const view = new MarkdownView(vault.files.get(path), vault.contents.get(path));
	const { editor } = view;
	workspace.view = view;
	plugin.sync.typingPauseMs = TYPING_PAUSE_MS;
	const edited = () => workspace.trigger('editor-change', editor, view);

	return {
		editor,
		get text() {
			return editor.getValue();
		},
		get lines() {
			return editor.getValue().split('\n');
		},
		/** Type at the cursor, one character at a time. */
		type(text) {
			for (const char of text) {
				const { line, ch } = editor.getCursor();
				editor.replaceRange(char, { line, ch });
				editor.setCursor(char === '\n' ? { line: line + 1, ch: 0 } : { line, ch: ch + 1 });
				edited();
			}
		},
		backspace(count) {
			for (let i = 0; i < count; i++) {
				const { line, ch } = editor.getCursor();
				const from = ch > 0 ? { line, ch: ch - 1 } : { line: line - 1, ch: editor.getLine(line - 1).length };
				editor.replaceRange('', from, { line, ch });
				edited();
			}
		},
		/** Click somewhere in the text, or move there with the arrow keys. */
		moveTo(line, ch = editor.getLine(line).length) {
			editor.setCursor({ line, ch });
			triggerDom('keyup');
		},
		/** Click a checkbox, or cut, paste or undo: any change made in one go. */
		replace(from, to) {
			const start = editor.getValue().indexOf(from);
			if (start === -1) throw new Error(`Not in the note: ${from}`);
			const at = (offset) => {
				const before = editor.getValue().slice(0, offset).split('\n');
				return { line: before.length - 1, ch: before.at(-1).length };
			};
			editor.replaceRange(to, at(start), at(start + from.length));
			edited();
		},
		/** Obsidian writes the editor's text to the file, some time after an edit. */
		autosave() {
			vault.changeOutside(path, editor.getValue());
		},
		/** Stop typing, and let the plugin do what it does then. */
		async pause() {
			await new Promise((resolve) => setTimeout(resolve, TYPING_PAUSE_MS * 2));
			while (plugin.sync.running) await plugin.sync.running;
		},
	};
}
