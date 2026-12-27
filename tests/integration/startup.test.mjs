// Startup must not hold Obsidian up, and must not litter the vault.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, taskLine } from './support/harness.mjs';
import { FakeTodoist } from './support/fakeTodoist.mjs';

const reports = (world) => world.vault.written.filter((path) => path.includes('/reports/'));

/** A long-lived vault: hundreds of finished tasks spread over many notes. */
function longLivedWorld(overrides = {}) {
	const todoist = new FakeTodoist();
	const notes = {};
	for (let n = 0; n < 70; n++) {
		const lines = [];
		for (let t = 0; t < 10; t++) {
			const { id } = todoist.addTask({ content: `Finished ${n}-${t}` });
			todoist.complete(id);
			lines.push(taskLine(`Finished ${n}-${t}`, id, { done: true }));
		}
		notes[`Note ${n}.md`] = lines.join('\n');
	}
	for (let i = 0; i < 300; i++) todoist.addTask({ content: `Only in Todoist ${i}` });
	return createWorld({ todoist, notes, ...overrides });
}

test('onload does not wait for the network or read the vault', async (t) => {
	const world = longLivedWorld();
	t.after(() => world.stop());
	world.todoist.latency = 200;

	const started = performance.now();
	await world.plugin.onload();
	const elapsed = performance.now() - started;

	assert.deepEqual(world.todoist.requests, [], 'no requests while Obsidian is starting');
	assert.equal(world.vault.counts.reads, 0, 'no notes read while Obsidian is starting');
	assert.ok(elapsed < 200, `onload took ${elapsed.toFixed(0)}ms`);
});

test('starting up writes no report into the vault', async (t) => {
	const world = longLivedWorld();
	t.after(() => world.stop());
	await world.start();
	assert.deepEqual(reports(world), []);
});

test('the scheduled database check writes no report into the vault', async (t) => {
	const world = longLivedWorld({ settings: { lastDatabaseCheckAutoTime: 0 } });
	t.after(() => world.stop());
	await world.start();
	await world.sync();
	assert.deepEqual(reports(world), []);
});

test('verifying the database on request keeps a single report', async (t) => {
	const world = longLivedWorld();
	t.after(() => world.stop());
	await world.start();
	for (let i = 0; i < 3; i++) {
		const { reportPath } = await world.plugin.databaseChecker.checkDatabase(undefined, { writeReport: true });
		assert.ok(world.note(reportPath));
	}
	assert.equal([...world.vault.contents.keys()].filter((path) => path.includes('/reports/')).length, 1);
});

test('starting offline still loads, and syncs once the connection is back', async (t) => {
	const todoist = new FakeTodoist();
	const world = createWorld({ todoist, notes: { 'A.md': '- [ ] Call the bank #todoist' }, settings: { enableFullVaultSync: true } });
	t.after(() => world.stop());
	todoist.offline = true;
	await world.start();
	todoist.offline = false;
	await world.sync();
	assert.equal(todoist.active.length, 1);
});
