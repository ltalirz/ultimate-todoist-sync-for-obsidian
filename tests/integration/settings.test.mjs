// The settings page and the dialogs: that they show up complete, and do what they say.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, taskLine } from './support/harness.mjs';
import { clashes, OBSIDIAN_MEMBERS, settingsIn } from './support/ui.mjs';
import { FakeTodoist } from './support/fakeTodoist.mjs';

const SETTINGS = [
	'API token',
	'Enable sync', 'Sync interval', 'Default project', 'Full vault sync', 'Excluded folders', 'Link to the Todoist app',
	'Send changes to Todoist', 'What to send',
	'Bring changes to the vault', 'What to bring', 'If both sides changed',
	'Agent folder',
	'Primary device',
	'Sync now', 'Keep a log', 'Log',
	'Storage folder', 'Back up Todoist', 'Back up settings', 'Restore settings', 'Reset settings',
];

async function openSettings(t, options) {
	const world = createWorld(options);
	t.after(() => world.stop());
	await world.start();
	const { tab } = world.ui;
	tab.display();
	return {
		world,
		tab,
		/** The nth control of a setting, as currently shown. */
		control: (name, n = 0) => settingsIn(tab.containerEl).get(name).controls[n],
	};
}

test('every setting is shown, again and again', async (t) => {
	const { tab } = await openSettings(t);
	tab.display();
	assert.deepEqual([...settingsIn(tab.containerEl).keys()], SETTINGS);
	assert.equal(tab.containerEl.all((el) => el.setting).length, SETTINGS.length);
});

test('the page also shows before anything is set up, and while offline', async (t) => {
	const todoist = new FakeTodoist();
	todoist.offline = true;
	for (const settings of [{ todoistAPIToken: '', initialized: false }, {}]) {
		const { tab } = await openSettings(t, { todoist, settings });
		assert.deepEqual([...settingsIn(tab.containerEl).keys()], SETTINGS);
	}
});

test('no name of ours is one that Obsidian uses itself', async (t) => {
	const { world, tab, control } = await openSettings(t, { notes: { 'A.md': '' } });
	const { obsidian, plugin, ui } = world;
	await control('Log').click();
	await control('Excluded folders').click();
	ui.commands.find(({ id }) => id.startsWith('set-default-project')).editorCallback({}, { file: { path: 'A.md' } });
	assert.equal(ui.opened.length, 3);

	assert.deepEqual(clashes(plugin, new obsidian.Plugin(), OBSIDIAN_MEMBERS.Plugin), []);
	assert.deepEqual(clashes(tab, new obsidian.PluginSettingTab(), OBSIDIAN_MEMBERS.PluginSettingTab), []);
	for (const modal of ui.opened) assert.deepEqual(clashes(modal, new obsidian.Modal(), OBSIDIAN_MEMBERS.Modal), []);
});

test('toggles and choices show the current value and change it', async (t) => {
	const { world, tab, control } = await openSettings(t);
	const cases = {
		'Enable sync': ['syncEnabled', false],
		'Full vault sync': ['enableFullVaultSync', true],
		'Link to the Todoist app': ['useAppURI', false],
		'Send changes to Todoist': ['obsidianToTodoistEnabled', false],
		'What to send': ['obsidianToTodoistScope', 'create-and-complete'],
		'Bring changes to the vault': ['todoistToObsidianEnabled', undefined],
		'What to bring': ['todoistToObsidianScope', 'full'],
		'If both sides changed': ['conflictResolutionStrategy', 'obsidian-wins'],
		'Keep a log': ['enableLog', undefined],
	};
	for (const [name, [key, value = !world.plugin.settings[key]]] of Object.entries(cases)) {
		assert.equal(control(name).value, world.plugin.settings[key], name);
		await control(name).choose(value);
		assert.equal(world.plugin.settings[key], value, name);
		tab.display();
		assert.equal(control(name).value, value, name);
	}
});

test('the default project can be chosen from those in Todoist', async (t) => {
	const todoist = new FakeTodoist();
	todoist.projects.push({ id: 'work1', name: 'Work' });
	const { world, control } = await openSettings(t, { todoist, settings: { enableFullVaultSync: true }, notes: { 'A.md': '' } });
	await control('Default project').choose('work1');
	assert.equal(world.plugin.settings.defaultProjectName, 'Work');
	await world.change('A.md', '- [ ] Report');
	assert.equal(todoist.active[0].project_id, 'work1');
});

test('the sync interval has to make sense', async (t) => {
	const { world, control } = await openSettings(t);
	const before = world.plugin.settings.automaticSynchronizationInterval;
	for (const [value, expected] of [['5', before], ['soon', before], ['', before], ['60', 60]]) {
		control('Sync interval').setValue(value);
		await control('Sync interval', 1).click();
		assert.equal(world.plugin.settings.automaticSynchronizationInterval, expected, value);
	}
});

test('the agent folder can be entered', async (t) => {
	const { world, control } = await openSettings(t);
	await control('Agent folder').choose(' devbox:/home/me/repos ');
	assert.equal(world.plugin.settings.agentWorkspace, 'devbox:/home/me/repos');
});

test('connecting with a new token starts the sync', async (t) => {
	const { world, control } = await openSettings(t, {
		settings: { todoistAPIToken: '', initialized: false, enableFullVaultSync: true },
		notes: { 'A.md': '- [ ] Call the bank' },
	});
	assert.deepEqual(world.todoist.requests, []);
	assert.equal(control('API token').inputEl.type, 'password');
	control('API token').setValue(' new-token ');
	await control('API token', 2).click();
	await world.sync();
	assert.equal(world.plugin.settings.todoistAPIToken, 'new-token');
	assert.deepEqual(world.todoist.active.map((i) => i.content), ['Call the bank']);
});

test('folders can be excluded', async (t) => {
	const { world, control } = await openSettings(t, {
		settings: { enableFullVaultSync: true },
		notes: { 'Archive/Old.md': '', 'Work/B.md': '' },
	});
	await control('Excluded folders').click();
	const { contentEl } = world.ui.opened[0];
	contentEl.withText('Archive').click();
	contentEl.withText('Save').click();
	assert.deepEqual(world.plugin.settings.excludedFolders, ['Archive']);
	assert.ok(world.ui.tab.containerEl.withText('Archive'), 'and the page says so');
	await world.change('Archive/Old.md', '- [ ] Not this');
	assert.equal(world.todoist.active.length, 0);
});

test('the log shows what was synced, and can be searched and cleared', async (t) => {
	const todoist = new FakeTodoist();
	const { id } = todoist.addTask({ content: 'Buy milk' });
	const { world, control } = await openSettings(t, { todoist, settings: { enableLog: true }, notes: { 'A.md': taskLine('Buy milk', id) } });
	todoist.complete(id);
	await world.sync();
	await control('Log').click();
	const { contentEl } = world.ui.opened[0];
	const list = contentEl.querySelector('.log-viewer-list');
	assert.match(list.textContent, new RegExp(id));

	const search = contentEl.querySelector('input');
	search.value = 'no such thing';
	search.dispatchEvent({ type: 'input' });
	assert.doesNotMatch(list.textContent, new RegExp(id));
	search.value = '';
	contentEl.withText('Clear Logs').click();
	assert.match(list.textContent, /No logs/);
});

test('a note can have its own default project', async (t) => {
	const todoist = new FakeTodoist();
	todoist.projects.push({ id: 'home1', name: 'Home' });
	const { world } = await openSettings(t, { todoist, notes: { 'A.md': '' } });
	world.ui.commands.find(({ id }) => id.startsWith('set-default-project')).editorCallback({}, { file: { path: 'A.md' } });
	const [modal] = world.ui.opened;
	await settingsIn(modal.contentEl).get('Default project').controls[0].choose('home1');
	assert.ok(modal.isClosed);
	assert.deepEqual(world.plugin.settings.fileMetadata, { 'A.md': { defaultProjectId: 'home1' } });
});

test('the buttons for backups work', async (t) => {
	const { world, control } = await openSettings(t);
	t.after(() => delete globalThis.confirm);
	globalThis.confirm = () => true;
	await control('Back up Todoist').click();
	await control('Back up settings').click();
	await control('What to bring').choose('full');
	await control('Restore settings').click();
	assert.equal(world.plugin.settings.todoistToObsidianScope, 'status');
	await control('Reset settings').click();
	assert.equal(world.plugin.settings.todoistAPIToken, '');
	assert.deepEqual(world.notices.filter((notice) => /fail|could not/i.test(notice)), []);
});

test('the storage folder can be moved', async (t) => {
	const { world, control } = await openSettings(t);
	await control('Back up settings').click();
	control('Storage folder').setValue('/Elsewhere/');
	await control('Storage folder', 1).click();
	assert.equal(world.plugin.settings.storageDirectory, 'Elsewhere');
	const backups = [...world.vault.contents.keys()].filter((path) => path.includes('/backups/'));
	assert.ok(backups.length > 0 && backups.every((path) => path.startsWith('Elsewhere/')), backups.join());
});
