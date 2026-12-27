// The workflow this plugin is for: capture in Obsidian, work in Todoist, and see
// in the note when something is done. Each case here was once a bug report.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, taskLine } from './support/harness.mjs';
import { FakeTodoist } from './support/fakeTodoist.mjs';

/** Todoist owns a task once it exists; completion comes back to the note. */
const TODOIST_OWNS = { obsidianToTodoistScope: 'create-and-complete', todoistToObsidianEnabled: true };

async function linkedTask(t, { title = 'Buy milk', settings = TODOIST_OWNS } = {}) {
	const todoist = new FakeTodoist();
	const { id } = todoist.addTask({ content: title });
	const world = createWorld({ todoist, settings, notes: { 'A.md': taskLine(title, id) } });
	t.after(() => world.stop());
	await world.start();
	return { world, todoist, id };
}

test('a new #todoist line becomes one Todoist task, however often it syncs', async (t) => {
	const { world, todoist } = await linkedTask(t);
	world.vault.contents.set('A.md', `${world.note('A.md')}\n- [ ] Call the bank #todoist`);
	for (let i = 0; i < 3; i++) await world.sync();

	assert.deepEqual(todoist.active.map((i) => i.content), ['Buy milk', 'Call the bank']);
	assert.match(world.note('A.md'), new RegExp(`Call the bank.*todoist_id:: ${todoist.active[1].id}`));
});

test('full vault sync picks up untagged tasks', async (t) => {
	const world = createWorld({
		settings: { ...TODOIST_OWNS, enableFullVaultSync: true },
		notes: { 'A.md': '- [ ] No tag here\nplain text' },
	});
	t.after(() => world.stop());
	await world.start();
	await world.sync();
	assert.deepEqual(world.todoist.active.map((i) => i.content), ['No tag here']);
	assert.match(world.note('A.md'), /plain text$/);
});

test('completing in Todoist ticks the note on the next sync', async (t) => {
	const { world, todoist, id } = await linkedTask(t);
	todoist.complete(id);
	await world.sync();
	assert.match(world.note('A.md'), /^- \[x\] Buy milk/);
});

test('a completion that happened while Obsidian was closed is still found', async (t) => {
	const todoist = new FakeTodoist();
	const { id } = todoist.addTask({ content: 'Buy milk' });
	const world = createWorld({ todoist, settings: TODOIST_OWNS, notes: { 'A.md': taskLine('Buy milk', id) } });
	t.after(() => world.stop());
	todoist.complete(id); // the first sync is a full one, where the task is just absent
	await world.start();
	await world.sync();
	assert.match(world.note('A.md'), /^- \[x\] Buy milk/);
});

test('ticking the note completes the task in Todoist', async (t) => {
	const { world, todoist, id } = await linkedTask(t);
	world.vault.contents.set('A.md', world.note('A.md').replace('[ ]', '[x]'));
	await world.sync();
	assert.equal(todoist.items.get(id).checked, true);
});

test('ticking the note while offline still completes the task later', async (t) => {
	const { world, todoist, id } = await linkedTask(t);
	todoist.offline = true;
	world.vault.contents.set('A.md', world.note('A.md').replace('[ ]', '[x]'));
	await world.sync();
	todoist.offline = false;
	await world.sync();
	assert.equal(todoist.items.get(id).checked, true);
});

test('a task missing from an outdated local copy is not written off', async (t) => {
	const { world, todoist, id } = await linkedTask(t);
	const { todoistSyncAPI, obsidianToTodoist } = world.plugin;
	todoistSyncAPI.syncData.items = [];
	todoistSyncAPI.lastSyncedAt = 0;
	todoist.offline = true;
	const ticked = world.note('A.md').replace('[ ]', '[x]');
	await obsidianToTodoist.lineModifiedTaskCheck('A.md', ticked, 0, ticked);
	assert.equal(world.plugin.settings.taskFileMapping[id].syncEnabled, true);
});

test('editing a line just after completing it in Todoist does not lose the tick', async (t) => {
	const { world, todoist, id } = await linkedTask(t);
	todoist.complete(id);
	const line = world.note('A.md');
	await world.plugin.todoistSyncAPI.initializeSync();
	await world.plugin.obsidianToTodoist.lineModifiedTaskCheck('A.md', line, 0, line);
	await world.sync();
	assert.match(world.note('A.md'), /^- \[x\] Buy milk/);
});

test('changes made in Todoist are not reverted', async (t) => {
	const { world, todoist, id } = await linkedTask(t);
	const due = { date: '2026-09-01', string: '1 Sep', lang: 'en', is_recurring: false, timezone: null };
	todoist.edit(id, { due, content: 'Buy oat milk', priority: 4, labels: ['todoist', 'errands'] });
	for (let i = 0; i < 3; i++) await world.sync();

	const task = todoist.items.get(id);
	assert.equal(task.due?.date, '2026-09-01');
	assert.equal(task.content, 'Buy oat milk');
	assert.equal(task.priority, 4);
	assert.deepEqual(task.labels, ['todoist', 'errands']);
});

test('removing the line keeps the task in Todoist', async (t) => {
	const { world, todoist, id } = await linkedTask(t);
	world.vault.contents.set('A.md', 'tidied up');
	await world.sync();
	assert.equal(todoist.items.get(id).is_deleted, false);
});

test('a finished task is not relinked to an open one with the same title', async (t) => {
	const todoist = new FakeTodoist();
	const done = todoist.addTask({ content: 'Weekly review' });
	todoist.complete(done.id);
	const open = todoist.addTask({ content: 'Weekly review' });
	const world = createWorld({
		todoist,
		settings: TODOIST_OWNS,
		notes: { 'Old.md': taskLine('Weekly review', done.id, { done: true }) },
	});
	t.after(() => world.stop());
	await world.start();

	const result = await world.plugin.databaseChecker.checkDatabase();
	assert.deepEqual(result.issues.filter((i) => i.type === 'mapping_legacy_id'), []);
	assert.ok(!world.note('Old.md').includes(open.id));
});

for (const todoistToObsidianEnabled of [true, false]) {
	test(`finished tasks cost no request each (pull ${todoistToObsidianEnabled ? 'on' : 'off'})`, async (t) => {
		const todoist = new FakeTodoist();
		const lines = Array.from({ length: 100 }, (_, i) => {
			const { id } = todoist.addTask({ content: `Finished ${i}` });
			todoist.complete(id);
			return taskLine(`Finished ${i}`, id, { done: true });
		});
		const world = createWorld({
			todoist,
			settings: { ...TODOIST_OWNS, todoistToObsidianEnabled },
			notes: { 'A.md': lines.join('\n') },
		});
		t.after(() => world.stop());
		await world.start();
		assert.ok(todoist.requests.length <= 3, `${todoist.requests.length} requests`);
		assert.ok(Object.values(world.plugin.settings.taskFileMapping).every((m) => m.status === 'nonActive'));
	});
}

test('a large backlog of completions is worked off over several syncs', async (t) => {
	const todoist = new FakeTodoist();
	const lines = Array.from({ length: 100 }, (_, i) => {
		const { id } = todoist.addTask({ content: `Done elsewhere ${i}` });
		todoist.complete(id);
		return taskLine(`Done elsewhere ${i}`, id);
	});
	const world = createWorld({ todoist, settings: TODOIST_OWNS, notes: { 'A.md': lines.join('\n') } });
	t.after(() => world.stop());
	await world.start();
	assert.ok(todoist.requests.length <= 45, `${todoist.requests.length} requests in the first sync`);
	await world.sync();
	await world.sync();
	assert.equal(world.note('A.md').match(/^- \[x\]/gm)?.length, 100);
});

test('an idle sync of a long-lived vault writes no notes and stays off the network', async (t) => {
	const todoist = new FakeTodoist();
	const notes = {};
	for (let n = 0; n < 70; n++) {
		notes[`Note ${n}.md`] = Array.from({ length: 10 }, (_, i) => {
			const { id } = todoist.addTask({ content: `Finished ${n}-${i}` });
			todoist.complete(id);
			return taskLine(`Finished ${n}-${i}`, id, { done: true });
		}).join('\n');
	}
	const world = createWorld({ todoist, notes, settings: TODOIST_OWNS });
	t.after(() => world.stop());
	await world.start();
	await world.sync(); // settles whatever a first pass has to settle

	world.vault.resetCounts();
	todoist.resetRequests();
	await world.sync();

	assert.equal(world.vault.counts.writes, 0, 'notes written');
	assert.ok(todoist.requests.length <= 2, `${todoist.requests.length} requests: ${todoist.requests.slice(0, 5)}`);
	assert.ok(world.vault.counts.reads <= 70, `${world.vault.counts.reads} reads for 70 notes`);
});
