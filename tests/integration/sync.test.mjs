// The workflow this plugin is for: capture in Obsidian, work in Todoist, and see
// in the note when something is done. Many of these were once bug reports.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, taskLine } from './support/harness.mjs';
import { FakeTodoist } from './support/fakeTodoist.mjs';

const BOTH_FULL = { obsidianToTodoistScope: 'full', todoistToObsidianScope: 'full' };
const due = (date, extra = {}) => ({ date, string: date, lang: 'en', is_recurring: false, timezone: null, ...extra });

/** One open task that is linked and synced. */
async function linkedTask(t, { title = 'Buy milk', settings = {}, fields = {}, notes = {} } = {}) {
	const todoist = new FakeTodoist();
	const { id } = todoist.addTask({ content: title, ...fields });
	const world = createWorld({ todoist, settings, notes: { 'A.md': taskLine(title, id), ...notes } });
	t.after(() => world.stop());
	await world.start();
	return { world, todoist, id, task: () => todoist.items.get(id) };
}

// ---------------------------------------------------------------------- new tasks

test('a new #todoist line becomes one Todoist task, however often it syncs', async (t) => {
	const { world, todoist } = await linkedTask(t);
	await world.change('A.md', `${world.note('A.md')}\n- [ ] Call the bank 📅 2026-09-01 !!3 #errands #todoist`);
	for (let i = 0; i < 3; i++) await world.sync();

	assert.deepEqual(todoist.active.map((i) => i.content), ['Buy milk', 'Call the bank']);
	const created = todoist.active[1];
	assert.deepEqual([created.due.date, created.priority, created.labels], ['2026-09-01', 3, ['errands', 'todoist']]);
	assert.match(created.description, /^\[A\.md\]\(obsidian:\/\/open\?vault=Test%20Vault&file=A\.md\)$/);
	assert.match(world.note('A.md'), new RegExp(`Call the bank.*todoist_id:: ${created.id}`));
});

test('full vault sync picks up untagged tasks', async (t) => {
	const world = createWorld({ settings: { enableFullVaultSync: true, excludedFolders: ['Archive'] }, notes: {
		'A.md': '- [ ] No tag here\nplain text\n- [ ] ',
		'Archive/B.md': '- [ ] Not this one',
	} });
	t.after(() => world.stop());
	await world.start();
	assert.deepEqual(world.todoist.active.map((i) => i.content), ['No tag here']);
	assert.match(world.note('A.md'), /plain text/);
});

test('without full vault sync, #todoist lines in notes nobody touches stay as they are', async (t) => {
	const world = createWorld({ notes: { 'Old.md': '- [ ] From years ago #todoist' } });
	t.after(() => world.stop());
	await world.start();
	assert.equal(world.todoist.active.length, 0);
	await world.change('Old.md', '- [ ] From years ago, edited #todoist');
	assert.equal(world.todoist.active.length, 1);
});

test('subtasks, project tags and per-note projects are respected', async (t) => {
	const todoist = new FakeTodoist();
	todoist.projects.push({ id: 'work1', name: 'Work' }, { id: 'home1', name: 'Home' });
	const world = createWorld({
		todoist,
		settings: { enableFullVaultSync: true, fileMetadata: { 'A.md': { defaultProjectId: 'home1' } } },
		notes: { 'A.md': '- [ ] Parent\n\t- [ ] Child\n- [ ] Report #Work' },
	});
	t.after(() => world.stop());
	await world.start();
	const [parent, child, report] = todoist.active;
	assert.equal(parent.project_id, 'home1');
	assert.equal(child.parent_id, parent.id);
	assert.equal(report.project_id, 'work1');
});

test('a task that Todoist refuses does not hold up the others', async (t) => {
	const { world, todoist } = await linkedTask(t);
	todoist.refuse = (body) => body?.content === 'Bad';
	await world.change('A.md', `${world.note('A.md')}\n- [ ] Bad #todoist\n- [ ] Good #todoist`);
	assert.deepEqual(todoist.active.map((i) => i.content), ['Buy milk', 'Good']);
});

// --------------------------------------------------------------------- completion

test('completing in Todoist ticks the note on the next sync', async (t) => {
	const { world, todoist, id } = await linkedTask(t);
	todoist.complete(id);
	await world.sync();
	assert.match(world.note('A.md'), /^- \[x\] Buy milk/);
});

test('a completion that happened while Obsidian was closed is still found', async (t) => {
	const todoist = new FakeTodoist();
	const { id } = todoist.addTask({ content: 'Buy milk' });
	todoist.complete(id); // the first sync is a full one, where the task is just absent
	const world = createWorld({ todoist, notes: { 'A.md': taskLine('Buy milk', id) } });
	t.after(() => world.stop());
	await world.start();
	assert.match(world.note('A.md'), /^- \[x\] Buy milk/);
});

test('a large backlog of completions is worked off over several syncs', async (t) => {
	const todoist = new FakeTodoist();
	const lines = Array.from({ length: 100 }, (_, i) => {
		const { id } = todoist.addTask({ content: `Done elsewhere ${i}` });
		todoist.complete(id);
		return taskLine(`Done elsewhere ${i}`, id);
	});
	const world = createWorld({ todoist, notes: { 'A.md': lines.join('\n') } });
	t.after(() => world.stop());
	await world.start();
	assert.ok(todoist.requests.length <= 45, `${todoist.requests.length} requests in the first sync`);
	await world.sync();
	await world.sync();
	assert.equal(world.note('A.md').match(/^- \[x\]/gm)?.length, 100);
});

test('ticking and unticking the note completes and reopens the task', async (t) => {
	const { world, task } = await linkedTask(t);
	await world.change('A.md', world.note('A.md').replace('[ ]', '[x]'));
	assert.equal(task().checked, true);
	await world.change('A.md', world.note('A.md').replace('[x]', '[ ]'));
	assert.equal(task().checked, false);
	assert.match(world.note('A.md'), /^- \[ \]/);
});

test('reopening in Todoist unticks the note', async (t) => {
	const { world, todoist, id } = await linkedTask(t);
	todoist.complete(id);
	await world.sync();
	todoist.edit(id, { checked: false });
	await world.sync();
	assert.match(world.note('A.md'), /^- \[ \] Buy milk/);
});

test('ticking the note while offline still completes the task later', async (t) => {
	const { world, todoist, task } = await linkedTask(t);
	todoist.offline = true;
	await world.change('A.md', world.note('A.md').replace('[ ]', '[x]'));
	todoist.offline = false;
	await world.sync();
	assert.equal(task().checked, true);
});

for (const todoistToObsidianEnabled of [true, false]) {
	test(`ticking a recurring task completes it once (pull ${todoistToObsidianEnabled ? 'on' : 'off'})`, async (t) => {
		const { world, todoist, task } = await linkedTask(t, {
			settings: { todoistToObsidianEnabled },
			fields: { due: due('2026-12-27', { is_recurring: true, string: 'every day' }) },
		});
		await world.change('A.md', world.note('A.md').replace('[ ]', '[x]'));
		for (let i = 0; i < 4; i++) await world.sync();
		assert.equal(todoist.requests.filter((r) => r.endsWith('/close')).length, 1);
		assert.equal(task().due.date, '2026-12-28');
		if (todoistToObsidianEnabled) assert.match(world.note('A.md'), /^- \[ \] Buy milk .*📅 2026-12-28/);
	});
}

// --------------------------------------------------------------------- both sides

for (const obsidianToTodoistScope of ['full', 'create-and-complete']) {
	test(`changes made in Todoist are not reverted (${obsidianToTodoistScope})`, async (t) => {
		const { world, todoist, id, task } = await linkedTask(t, { settings: { obsidianToTodoistScope } });
		todoist.edit(id, { due: due('2026-09-01'), content: 'Buy oat milk', priority: 4, labels: ['todoist', 'errands'] });
		for (let i = 0; i < 3; i++) await world.sync();
		assert.deepEqual(
			[task().due.date, task().content, task().priority, task().labels],
			['2026-09-01', 'Buy oat milk', 4, ['todoist', 'errands']]
		);
		assert.match(world.note('A.md'), /^- \[ \] Buy milk .*📅 2026-09-01/, 'by default only the date reaches the note');
	});
}

test('with everything synced, each edit reaches the other side', async (t) => {
	const { world, todoist, id, task } = await linkedTask(t, { settings: BOTH_FULL });
	todoist.edit(id, { content: 'Buy oat milk', priority: 4, labels: ['todoist', 'at home'] });
	todoist.comment(id, 'the big one');
	await world.sync();
	assert.match(world.note('A.md'), /^- \[ \] Buy oat milk .*!!4 #at-home #todoist %%.*%%\n\t- .* the big one$/);

	await world.change('A.md', world.note('A.md').replace('oat milk', 'rice milk').replace('!!4 ', '').replace('#at-home', '#at-home #soon'));
	assert.deepEqual([task().content, task().priority, task().labels], ['Buy rice milk', 1, ['at home', 'soon', 'todoist']]);

	const note = world.note('A.md');
	for (let i = 0; i < 2; i++) await world.sync();
	assert.equal(world.note('A.md'), note, 'and then it settles');
});

for (const [strategy, winner] of [['todoist-wins', 'From Todoist'], ['obsidian-wins', 'From Obsidian']]) {
	test(`if both sides changed, ${strategy}`, async (t) => {
		const { world, todoist, id, task } = await linkedTask(t, { settings: { ...BOTH_FULL, conflictResolutionStrategy: strategy } });
		todoist.edit(id, { content: 'From Todoist' });
		await world.change('A.md', world.note('A.md').replace('Buy milk', 'From Obsidian'));
		await world.sync();
		assert.equal(task().content, winner);
		assert.match(world.note('A.md'), new RegExp(`^- \\[ \\] ${winner}`));
	});
}

test('clearing the date on either side clears it on the other', async (t) => {
	const { world, todoist, id, task } = await linkedTask(t, { fields: { due: due('2026-09-01') } });
	await world.change('A.md', world.note('A.md').replace(/ ?📅 \S+/, ''));
	assert.equal(task().due, null);
	todoist.edit(id, { due: due('2026-10-01') });
	await world.sync();
	todoist.edit(id, { due: null });
	await world.sync();
	assert.doesNotMatch(world.note('A.md'), /📅/);
});

test('edits made while sending is off are sent once it is on again', async (t) => {
	const { world, task } = await linkedTask(t, { settings: { obsidianToTodoistEnabled: false } });
	await world.change('A.md', world.note('A.md').replace('[ ]', '[x]').replace('milk', 'tea'));
	assert.equal(task().checked, false);
	world.plugin.updateSettings({ obsidianToTodoistEnabled: true });
	await world.sync();
	assert.deepEqual([task().checked, task().content], [true, 'Buy tea']);
});

// ----------------------------------------------------- moved, removed and lost lines

test('a line moved to another note keeps its task', async (t) => {
	const { world, id, task } = await linkedTask(t, { notes: { 'B.md': 'other' } });
	const line = world.note('A.md');
	world.vault.changeOutside('A.md', '');
	await world.change('B.md', `other\n${line}`);
	assert.equal(world.link(id).filePath, 'B.md');
	assert.match(task().description, /B\.md/);
	await world.change('B.md', world.note('B.md').replace('[ ]', '[x]'));
	assert.equal(task().checked, true);
});

test('a line that is cut and pasted later keeps its task', async (t) => {
	const { world, task } = await linkedTask(t, { notes: { 'B.md': 'other' } });
	const line = world.note('A.md');
	await world.change('A.md', '');
	await world.sync();
	assert.equal(task().is_deleted, false);
	await world.change('B.md', line);
	await world.change('B.md', line.replace('milk', 'tea'));
	assert.equal(task().content, 'Buy tea');
});

for (const [obsidianToTodoistScope, isDeleted] of [['full', true], ['create-and-complete', false]]) {
	test(`removing a line for good ${isDeleted ? 'deletes' : 'keeps'} the task (${obsidianToTodoistScope})`, async (t) => {
		const { world, id, task } = await linkedTask(t, { settings: { obsidianToTodoistScope } });
		await world.change('A.md', 'tidied up');
		world.link(id).missingSince -= 60_000;
		await world.sync();
		assert.equal(task().is_deleted, isDeleted);
		assert.equal(world.link(id), undefined);
	});
}

test('a note that disappears does not take its tasks with it', async (t) => {
	const { world, id, task } = await linkedTask(t);
	const text = world.note('A.md');
	await world.change('A.md', undefined);
	world.link(id).missingSince -= 60_000;
	await world.sync();
	assert.equal(task().is_deleted, false);
	await world.change('A.md', text.replace('milk', 'tea'));
	await world.change('A.md', text.replace('milk', 'coffee'));
	assert.equal(task().content, 'Buy coffee', 'and it is linked again when it comes back');
});

test('moving tasks into an excluded folder does not delete them', async (t) => {
	const { world, id, task } = await linkedTask(t, { settings: { excludedFolders: ['Archive'] }, notes: { 'Archive/B.md': '' } });
	const line = world.note('A.md');
	world.vault.changeOutside('A.md', '');
	await world.change('Archive/B.md', line);
	assert.equal(world.link(id).missingSince, undefined);
	assert.equal(task().is_deleted, false);
});

test('renaming a note takes its tasks and default project along', async (t) => {
	const { world, id, task } = await linkedTask(t, { settings: { fileMetadata: { 'A.md': { defaultProjectId: 'p1' } } } });
	world.vault.rename('A.md', 'Renamed.md');
	await world.sync();
	assert.equal(world.link(id).filePath, 'Renamed.md');
	assert.match(task().description, /Renamed\.md/);
	assert.deepEqual(world.plugin.settings.fileMetadata, { 'Renamed.md': { defaultProjectId: 'p1' } });
});

test('a copied line does not take the task away from the original', async (t) => {
	const { world, id, task } = await linkedTask(t, { notes: { 'Z.md': '' } });
	await world.change('Z.md', world.note('A.md').replace('milk', 'copy'));
	assert.equal(world.link(id).filePath, 'A.md');
	assert.equal(task().content, 'Buy milk');
});

test('tasks are recognised again after data.json was lost', async (t) => {
	const todoist = new FakeTodoist();
	const { id } = todoist.addTask({ content: 'Buy milk' });
	const world = createWorld({ todoist, mapped: false, settings: { enableFullVaultSync: true }, notes: { 'A.md': taskLine('Buy milk', id) } });
	t.after(() => world.stop());
	await world.start();
	assert.equal(todoist.items.size, 1, 'no duplicate');
	todoist.complete(id);
	await world.sync();
	assert.match(world.note('A.md'), /^- \[x\]/);
});

test('a task deleted in Todoist leaves its line alone, and is mentioned once', async (t) => {
	const { world, todoist, id } = await linkedTask(t);
	const line = world.note('A.md');
	todoist.remove(id);
	todoist.resetRequests();
	for (let i = 0; i < 3; i++) await world.sync();
	assert.equal(world.note('A.md'), line);
	assert.equal(world.notices.filter((n) => n.includes('no longer exist in Todoist')).length, 1);
	assert.equal(todoist.requests.filter((r) => r.startsWith('GET')).length, 1);
});

test('a line with an id from before the current API is left alone', async (t) => {
	const world = createWorld({ notes: { 'A.md': taskLine('Ancient', '2995104339') } });
	t.after(() => world.stop());
	await world.start();
	await world.sync();
	assert.equal(world.todoist.requests.filter((r) => r.startsWith('GET')).length, 1, 'asked about once');
	assert.equal(world.note('A.md'), taskLine('Ancient', '2995104339'));
});

// ----------------------------------------------------------------------- failures

test('a rejected token is reported once, and nothing is written off', async (t) => {
	const { world, todoist, id } = await linkedTask(t);
	todoist.status = 401;
	for (let i = 0; i < 3; i++) await world.sync();
	assert.equal(world.notices.filter((n) => n.includes('API token')).length, 1);
	assert.equal(world.link(id).done, undefined);
});

test('being told to slow down stops all requests for a while', async (t) => {
	const { world, todoist } = await linkedTask(t);
	todoist.status = 429;
	await world.sync();
	todoist.resetRequests();
	await world.sync();
	assert.deepEqual(todoist.requests, []);
});

test('a refused update is not mistaken for a deleted task', async (t) => {
	const { world, todoist, id, task } = await linkedTask(t);
	todoist.refuse = (body) => body?.content === 'Bad';
	await world.change('A.md', world.note('A.md').replace('Buy milk', 'Bad'));
	assert.equal(world.link(id).done, undefined);
	await world.change('A.md', world.note('A.md').replace('Bad', 'Good'));
	assert.equal(task().content, 'Good');
});

test('a task we have no access to does not hold up the others', async (t) => {
	const todoist = new FakeTodoist();
	const { id } = todoist.addTask({ content: 'Buy milk' });
	const world = createWorld({ todoist, notes: { 'A.md': `${taskLine('Not mine', 'foreign')}\n${taskLine('Buy milk', id, { done: true })}` } });
	t.after(() => world.stop());
	todoist.forbidden = 'foreign';
	await world.start();
	assert.equal(todoist.items.get(id).checked, true);
	assert.equal(world.link('foreign').done, true);
});
