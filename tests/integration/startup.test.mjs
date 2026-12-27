// Startup must not hold Obsidian up, and must not litter the vault.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, DATA, taskLine } from './support/harness.mjs';
import { FakeTodoist } from './support/fakeTodoist.mjs';

/** A long-lived vault: hundreds of finished tasks spread over many notes. */
function longLivedWorld(overrides = {}) {
	const todoist = new FakeTodoist();
	const notes = {};
	for (let n = 0; n < 70; n++) {
		notes[`Note ${n}.md`] = Array.from({ length: 10 }, (_, i) => {
			const { id } = todoist.addTask({ content: `Finished ${n}-${i}` });
			todoist.complete(id);
			return taskLine(`Finished ${n}-${i}`, id, { done: true });
		}).join('\n');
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

for (const mapped of [true, false]) {
	test(`finished tasks are nothing to report or ask about (${mapped ? 'known' : 'data.json lost'})`, async (t) => {
		const world = longLivedWorld({ mapped });
		t.after(() => world.stop());
		await world.start();
		assert.equal(world.todoist.requests.length, 1, 'one request in all');
		assert.deepEqual(world.notices, []);
		assert.equal(world.vault.counts.writes, 0);
		assert.deepEqual(world.vault.written.filter((path) => path !== DATA && path !== `${DATA}.tmp` && !path.includes('/backups/settings/')), []);
	});
}

test('an idle sync opens no notes and writes nothing', async (t) => {
	const world = longLivedWorld();
	t.after(() => world.stop());
	await world.start();
	world.vault.resetCounts();
	world.todoist.resetRequests();
	await world.sync();
	assert.equal(world.todoist.requests.length, 1);
	assert.equal(world.vault.counts.reads, 0);
	assert.deepEqual(world.vault.written, []);
});

test('starting offline still loads, and syncs once the connection is back', async (t) => {
	const world = createWorld({ notes: { 'A.md': '- [ ] Call the bank #todoist' }, settings: { enableFullVaultSync: true } });
	t.after(() => world.stop());
	world.todoist.offline = true;
	await world.start();
	world.todoist.offline = false;
	await world.sync();
	assert.equal(world.todoist.active.length, 1);
	assert.ok(!world.notices.some((notice) => notice.includes('failed')), 'being offline is not an error');
});

test('a second device leaves both sides alone', async (t) => {
	const world = createWorld({ notes: { 'A.md': '- [ ] Call the bank #todoist' }, settings: { enableFullVaultSync: true, primaryDeviceId: 'other' } });
	t.after(() => world.stop());
	await world.start();
	assert.deepEqual(world.todoist.requests, []);
});

test('upgrading from version 1 revives blocked tasks without a flood of anything', async (t) => {
	const todoist = new FakeTodoist();
	const conflicted = todoist.addTask({ content: 'Renamed in Todoist' });
	const missing = todoist.addTask({ content: 'Done long ago' });
	todoist.complete(missing.id);
	const world = createWorld({
		todoist,
		notes: { 'A.md': [taskLine('Old name', conflicted.id), taskLine('Done long ago', missing.id)].join('\n') },
		settings: {
			schemaVersion: 1,
			conflictResolutionStrategy: 'manual',
			todoistToObsidianEnabled: true,
			taskFileMapping: {
				[conflicted.id]: { filePath: 'A.md', status: 'conflicted', syncEnabled: false, issues: { x: {} } },
				[missing.id]: { filePath: 'A.md', status: 'issue', syncEnabled: false },
			},
		},
	});
	t.after(() => world.stop());
	await world.start();

	assert.equal(todoist.items.get(conflicted.id).content, 'Renamed in Todoist', 'the old line is not pushed');
	assert.match(world.note('A.md'), /\[x\] Done long ago/);
	assert.ok([...world.vault.contents.keys()].some((path) => path.includes('/backups/settings/')), 'the old settings are backed up');
	assert.equal(JSON.parse(world.note(DATA)).schemaVersion, 2);
});
