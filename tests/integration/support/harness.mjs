// Boots the real, bundled plugin against an in-memory vault and a fake Todoist.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { createObsidianModule, FakeVault, FakeWorkspace } from './obsidian.mjs';
import { FakeTodoist } from './fakeTodoist.mjs';

const nodeRequire = createRequire(import.meta.url);
const bundle = readFileSync(new URL('../../.build/plugin.cjs', import.meta.url), 'utf8');
const PLUGIN_DIR = '.obsidian/plugins/ultimate-todoist-sync';

globalThis.window ??= globalThis;
globalThis.document ??= {};

export const taskLine = (title, id, { done = false } = {}) =>
	`- [${done ? 'x' : ' '}] ${title} [link](todoist://task?id=${id}) #todoist %%[todoist_id:: ${id}]%%`;

/**
 * @param notes     path -> markdown
 * @param settings  overrides for data.json; `mapped` builds taskFileMapping from
 *                  every todoist_id found in the notes, as after a normal sync
 */
export function createWorld({ notes = {}, settings = {}, mapped = true, todoist = new FakeTodoist() } = {}) {
	const vault = new FakeVault(notes);
	const workspace = new FakeWorkspace();
	const { module: obsidian, notices } = createObsidianModule({ requestUrl: todoist.handle });

	const taskFileMapping = {};
	if (mapped) {
		for (const [filePath, text] of Object.entries(notes)) {
			for (const [, id] of text.matchAll(/todoist_id:: ?(\w+)/g)) {
				taskFileMapping[id] = {
					filePath,
					status: 'active',
					syncEnabled: true,
					updated_at: todoist.items.get(id)?.updated_at,
				};
			}
		}
	}
	vault.contents.set(`${PLUGIN_DIR}/data.json`, JSON.stringify({
		initialized: true,
		apiInitialized: true,
		todoistAPIToken: 'fake-token',
		schemaVersion: 1,
		primaryDeviceId: 'device-under-test',
		lastFullSyncTime: Date.now(),
		lastDatabaseCheckAutoTime: Date.now(),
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
		note: (path) => vault.contents.get(path),
		/** Load the plugin and let everything it deferred past startup finish. */
		async start() {
			await plugin.onload();
			workspace.finishStartup();
			await plugin.startupComplete;
		},
		sync: () => plugin.scheduler.run(),
		async stop() {
			plugin.stopIntervals();
			await plugin.onunload();
		},
	};
}
