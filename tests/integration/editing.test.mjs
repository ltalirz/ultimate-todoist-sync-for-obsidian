// What happens while the user is working in a note: typing, moving the cursor,
// clicking a checkbox, cutting and pasting, with Obsidian saving in between.
//
// The editor is simulated (see openEditor in support/harness.mjs). It rejects
// positions outside the text and moves the cursor the way CodeMirror does.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, taskLine } from './support/harness.mjs';
import { FakeTodoist } from './support/fakeTodoist.mjs';

async function openNote(t, { text = '', settings = {}, notes = {}, todoist = new FakeTodoist() } = {}) {
	const world = createWorld({ todoist, settings, notes: { 'A.md': text, ...notes } });
	t.after(() => world.stop());
	await world.start();
	return { world, todoist, note: world.open('A.md') };
}

/** A note with one linked task, open in the editor. */
async function openLinked(t, options = {}) {
	const todoist = new FakeTodoist();
	const { id } = todoist.addTask({ content: 'Buy milk', ...options.fields });
	const opened = await openNote(t, { ...options, todoist, text: `${taskLine('Buy milk', id)}\nsome text` });
	return { ...opened, id, task: () => todoist.items.get(id) };
}

test('typing a task creates it once, after the last keystroke', async (t) => {
	const { todoist, note } = await openNote(t);
	todoist.resetRequests();
	note.type('- [ ] Buy milk #todoist');
	assert.deepEqual(todoist.requests, [], 'nothing is sent while typing');
	await note.pause();
	assert.deepEqual(todoist.active.map((i) => i.content), ['Buy milk']);
	assert.equal(note.text, taskLine('Buy milk', todoist.active[0].id));
});

test('typing can go on after the task has been linked', async (t) => {
	const { todoist, note } = await openNote(t);
	note.type('- [ ] Buy milk #todoist');
	await note.pause();
	note.type('\nnext line');
	assert.equal(note.lines[0], taskLine('Buy milk', todoist.active[0].id), 'the cursor was at the end, and still is');
	assert.equal(note.lines[1], 'next line');
});

test('typing while the task is being created loses nothing and duplicates nothing', async (t) => {
	const { todoist, note } = await openNote(t);
	todoist.onRequest = async (request) => {
		if (request !== 'POST /api/v1/tasks') return;
		todoist.onRequest = async () => {};
		note.editor.setCursor({ line: 0, ch: '- [ ] Buy milk'.length });
		note.type(' and eggs');
	};
	note.type('- [ ] Buy milk #todoist');
	await note.pause();
	await note.pause();
	assert.deepEqual(todoist.active.map((i) => i.content), ['Buy milk and eggs']);
	assert.equal(note.text, taskLine('Buy milk and eggs', todoist.active[0].id));
});

test('an untagged task waits until the cursor leaves its line', async (t) => {
	const { todoist, note } = await openNote(t, { settings: { enableFullVaultSync: true }, text: 'heading\n' });
	note.moveTo(1);
	note.type('- [ ] Buy');
	await note.pause();
	assert.equal(todoist.active.length, 0, 'the user is only pausing to think');
	note.type(' milk');
	await note.pause();
	note.moveTo(0);
	await note.pause();
	assert.deepEqual(todoist.active.map((i) => i.content), ['Buy milk']);
	assert.equal(note.lines[1], taskLine('Buy milk', todoist.active[0].id));
	assert.deepEqual(note.editor.getCursor(), { line: 0, ch: 7 }, 'the cursor is left where it was');
});

test('several tasks typed in a row are all created, in their own lines', async (t) => {
	const { todoist, note } = await openNote(t, { settings: { enableFullVaultSync: true } });
	note.type('- [ ] One\n- [ ] Two\n\t- [ ] Three\n');
	await note.pause();
	assert.deepEqual(todoist.active.map((i) => i.content), ['One', 'Two', 'Three']);
	assert.deepEqual(note.lines.slice(0, 2), ['One', 'Two'].map((title, i) => taskLine(title, todoist.active[i].id)));
	assert.equal(todoist.active[2].parent_id, todoist.active[1].id);
});

test('writing prose costs no requests', async (t) => {
	const { todoist, note } = await openLinked(t);
	todoist.resetRequests();
	note.moveTo(1);
	note.type(' about nothing in particular');
	await note.pause();
	note.autosave();
	await note.pause();
	assert.deepEqual(todoist.requests, []);
});

test('editing a title updates the task once, with the final text', async (t) => {
	const { todoist, note, task } = await openLinked(t);
	todoist.resetRequests();
	note.moveTo(0, '- [ ] Buy milk'.length);
	note.backspace(4);
	note.type('bread');
	await note.pause();
	assert.equal(task().content, 'Buy bread');
	assert.equal(todoist.requests.filter((r) => /tasks\//.test(r)).length, 1);
	assert.deepEqual(note.editor.getCursor(), { line: 0, ch: '- [ ] Buy bread'.length });
});

test('clicking the checkbox completes the task, and clicking again reopens it', async (t) => {
	const { note, task } = await openLinked(t);
	note.replace('[ ]', '[x]');
	await note.pause();
	assert.equal(task().checked, true);
	note.replace('[x]', '[ ]');
	await note.pause();
	assert.equal(task().checked, false);
});

test('a completion in Todoist is ticked in the open note, and survives the autosave', async (t) => {
	const { world, todoist, note, id } = await openLinked(t);
	note.moveTo(1, 4);
	todoist.complete(id);
	await world.sync();
	assert.match(note.lines[0], /^- \[x\] Buy milk/);
	assert.deepEqual(note.editor.getCursor(), { line: 1, ch: 4 });
	note.autosave();
	await world.sync();
	assert.match(world.note('A.md'), /^- \[x\] Buy milk/);
});

test('a change from Todoist does not disturb unsaved text in the same note', async (t) => {
	const { world, todoist, note, id } = await openLinked(t);
	note.moveTo(1);
	note.type(', not saved yet');
	await note.pause();
	todoist.edit(id, { due: { date: '2026-09-01' } });
	await world.sync();
	assert.match(note.lines[0], /📅 2026-09-01/);
	assert.equal(note.lines[1], 'some text, not saved yet');
});

test('the cursor stays put when Todoist changes the line it is on', async (t) => {
	const { world, todoist, note, id } = await openLinked(t);
	note.moveTo(0, '- [ ] Buy'.length);
	todoist.edit(id, { due: { date: '2026-09-01' } });
	await world.sync();
	assert.match(note.lines[0], /📅 2026-09-01/);
	assert.deepEqual(note.editor.getCursor(), { line: 0, ch: '- [ ] Buy'.length });
});

test('a scheduled sync waits for a pause in typing', async (t) => {
	const { world, todoist, note } = await openLinked(t);
	note.moveTo(1);
	todoist.resetRequests();
	note.type('typing');
	await world.sync();
	assert.deepEqual(todoist.requests, []);
	await note.pause();
	assert.equal(todoist.requests.length, 1, 'but is not skipped');
});

test('text typed while Todoist is answering is not lost', async (t) => {
	const { world, todoist, note, id } = await openLinked(t);
	note.moveTo(1);
	todoist.complete(id);
	todoist.onRequest = async () => {
		todoist.onRequest = async () => {};
		note.type('!');
	};
	await world.sync();
	await note.pause();
	assert.match(note.lines[0], /^- \[x\]/);
	assert.equal(note.lines[1], 'some text!');
});

test('cutting a task and pasting it elsewhere in the note keeps it', async (t) => {
	const { note, task, world, id } = await openLinked(t);
	const line = note.lines[0];
	note.replace(`${line}\n`, '');
	await note.pause();
	assert.equal(task().is_deleted, false);
	note.replace('some text', `some text\n${line}`);
	await note.pause();
	assert.equal(world.link(id).missingSince, undefined);
	note.replace('Buy milk', 'Buy tea');
	await note.pause();
	assert.equal(task().content, 'Buy tea');
});

test('deleting a line and undoing it keeps the task', async (t) => {
	const { note, task, world } = await openLinked(t);
	const line = note.lines[0];
	note.replace(line, '');
	await note.pause();
	await world.sync();
	note.editor.setCursor({ line: 0, ch: 0 });
	note.type(line);
	await note.pause();
	assert.deepEqual([task().is_deleted, task().content], [false, 'Buy milk']);
});

test('losing the connection while writing only delays the task', async (t) => {
	const { world, todoist, note } = await openNote(t);
	todoist.offline = true;
	note.type('- [ ] Buy milk #todoist');
	await note.pause();
	assert.equal(note.text, '- [ ] Buy milk #todoist');
	todoist.offline = false;
	await world.sync();
	assert.equal(note.text, taskLine('Buy milk', todoist.active[0].id));
});
