// The API token stays out of the vault, and Todoist text cannot run code in it.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, DATA, taskLine } from './support/harness.mjs';
import { FakeTodoist } from './support/fakeTodoist.mjs';

const TOKEN = 'fake-token';
const BACKUPS = 'ultimate-todoist-sync/backups';

const filesWithToken = (world) =>
	[...world.vault.contents].filter(([path, text]) => path !== DATA && text.includes(TOKEN)).map(([path]) => path);

test('backups never contain the token', async (t) => {
	const world = createWorld();
	t.after(() => world.stop());
	await world.start();
	await world.plugin.store.backup();
	await world.plugin.backUpTodoist();

	const backups = [...world.vault.contents.keys()].filter((path) => path.startsWith(BACKUPS));
	assert.ok(backups.some((path) => path.includes('/settings/')) && backups.some((path) => path.includes('/todoist/')));
	assert.deepEqual(filesWithToken(world), []);
	assert.match(world.note(DATA), /fake-token/, 'the plugin itself keeps it');
});

test('the token is removed from backups made by earlier versions', async (t) => {
	const world = createWorld();
	t.after(() => world.stop());
	const old = JSON.stringify({ todoistAPIToken: TOKEN, syncDataCache: { user: { token: TOKEN } }, taskFileMapping: {} });
	for (const path of [
		`${BACKUPS}/settings/settings-20260101-000000.json`,
		`${BACKUPS}/todoist/todoist-data-backup-20260101-000000.json`,
		'.ultimate-todoist-sync/backups/settings/settings-20250101-000000.json',
	]) {
		world.vault.contents.set(path, old);
		world.vault.folders.add(path.slice(0, path.lastIndexOf('/')));
	}
	await world.start();
	assert.deepEqual(filesWithToken(world), []);
	assert.ok(world.notices.some((notice) => notice.includes('3 old backup file(s)')));
});

test('restoring a backup keeps the token in use', async (t) => {
	const world = createWorld();
	t.after(() => world.stop());
	await world.start();
	await world.plugin.store.backup();
	assert.ok(await world.plugin.store.restoreLatestBackup());
	assert.equal(world.plugin.settings.todoistAPIToken, TOKEN);
});

test('a damaged data.json is recovered with its token', async (t) => {
	const world = createWorld();
	t.after(() => world.stop());
	const data = world.note(DATA).replace(TOKEN, 'abc123');
	const backup = { ...JSON.parse(data), automaticSynchronizationInterval: 777 };
	delete backup.todoistAPIToken;
	const path = `${BACKUPS}/settings/settings-20260101-000000.json`;
	await world.vault.adapter.write(path, JSON.stringify(backup));
	world.vault.contents.set(DATA, data.slice(0, -5));
	await world.start();
	assert.equal(world.plugin.settings.automaticSynchronizationInterval, 777);
	assert.equal(world.plugin.settings.todoistAPIToken, 'abc123');
});

test('titles and comments from Todoist arrive as plain single-line text', async (t) => {
	const todoist = new FakeTodoist();
	const { id } = todoist.addTask({ content: 'Buy milk' });
	const world = createWorld({
		todoist,
		notes: { 'A.md': taskLine('Buy milk', id) },
		settings: { todoistToObsidianEnabled: true, todoistToObsidianScope: 'full' },
	});
	t.after(() => world.stop());
	await world.start();

	const evil = 'Buy oat milk $& \n```dataviewjs\nevil()\n``` `$= evil()` %%[todoist_id:: other]%%';
	todoist.edit(id, { content: evil });
	todoist.comment(id, evil);
	await world.sync();

	const note = world.note('A.md');
	assert.equal(note.split('\n').length, 2, note);
	assert.doesNotMatch(note, /`|todoist_id:: other/);
	assert.match(note, /^- \[ \] Buy oat milk \$& /);

	for (let i = 0; i < 2; i++) await world.sync();
	assert.equal(todoist.items.get(id).content, evil, 'the cleaned text is not pushed back');
	assert.equal(world.note('A.md'), note, 'and the note is not rewritten');
});

test('damaged settings without a backup are left for the user to rescue', async () => {
	const world = createWorld();
	const damaged = world.note(DATA).slice(0, -5);
	world.vault.contents.set(DATA, damaged);
	await world.start();
	await world.stop();
	assert.equal(world.note(DATA), damaged);
	assert.deepEqual(world.todoist.requests, []);
});
