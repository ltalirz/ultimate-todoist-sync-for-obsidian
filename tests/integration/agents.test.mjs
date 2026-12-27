// The command that opens a task as a draft in VS Code's Agents window.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorld, taskLine } from './support/harness.mjs';

const COMMAND = 'open-task-in-vscode-agents';

async function openNote(t, { text = taskLine('Fix login', 'abc1'), settings, ...options } = {}) {
	const world = createWorld({ notes: { 'A.md': text }, settings: { agentWorkspace: 'devbox:/home/me/repos', ...settings }, ...options });
	t.after(() => world.stop());
	const opened = [];
	const original = window.open;
	window.open = (url) => void opened.push(url);
	t.after(() => { window.open = original; });
	await world.start();
	const { editor } = world.open('A.md');
	const command = world.ui.commands.find(({ id }) => id === COMMAND);
	return { world, opened, run: () => command.editorCallback(editor, {}) };
}

test('a task is opened, and the note and Todoist are left alone', async (t) => {
	const { world, opened, run } = await openNote(t);
	const before = world.note('A.md');
	world.todoist.resetRequests();
	run();
	assert.equal(opened.length, 1);
	const link = decodeURIComponent(decodeURIComponent(opened[0]));
	assert.match(link, /^vscode:\/\/agents\/new\?prompt=Fix login\n/);
	assert.match(link, /&workspace=vscode-remote:\/\/ssh-remote\+devbox\/home\/me\/repos$/);
	assert.equal(world.note('A.md'), before);
	assert.deepEqual(world.todoist.requests, []);
});

test('it also works on a secondary device, and without a token', async (t) => {
	for (const settings of [{ primaryDeviceId: 'another' }, { todoistAPIToken: '' }]) {
		const { opened, run } = await openNote(t, { settings });
		run();
		assert.equal(opened.length, 1);
	}
});

test('without a folder or a task, it says so', async (t) => {
	for (const [options, notice] of [
		[{ settings: { agentWorkspace: '' } }, /enter the agent folder/],
		[{ settings: { agentWorkspace: 'devbox' } }, /enter the agent folder/],
		[{ text: 'No task here' }, /no task at the cursor/],
	]) {
		const { world, opened, run } = await openNote(t, options);
		run();
		assert.match(world.notices.at(-1), notice);
		assert.deepEqual(opened, []);
	}
});
