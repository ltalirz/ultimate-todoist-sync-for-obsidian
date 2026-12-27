// Unit tests for handing a task to VS Code (src/agents/vscode.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { agentLink, agentPrompt, workspaceUri } from '../.build/agents/vscode.mjs';

const NOTE = [
	'Some text',
	'- [ ] Fix flaky login 📅 2026-12-30 !!4 #my-repo #agent [link](todoist://task?id=abc1) #todoist %%[todoist_id:: abc1]%%',
	'\t- Goal: no more `sleep` in the tests',
	'\t\t- see [the log](https://example.org/a?b=c&d=e)',
	'',
	'\t- [ ] Add a test [link](todoist://task?id=abc2) #todoist %%[todoist_id:: abc2]%%',
	'\t\t- twenty times in a row',
	'',
	'- [ ] Another task',
];

/** What VS Code makes of a link: URI.parse decodes the query, then URLSearchParams does so again. */
function received(link) {
	const [, query] = /^vscode:\/\/agents\/new\?([^#]*)$/.exec(link);
	return Object.fromEntries(new URLSearchParams(decodeURIComponent(query)));
}

test('the prompt has the task, its details and where it comes from', () => {
	assert.equal(agentPrompt(NOTE, 1), [
		'Fix flaky login',
		'',
		'- Goal: no more `sleep` in the tests',
		'\t- see [the log](https://example.org/a?b=c&d=e)',
		'',
		'- [ ] Add a test',
		'\t- twenty times in a row',
		'',
		'Tags: #agent #my-repo',
		'Todoist: https://app.todoist.com/app/task/abc1',
	].join('\n'));
});

test('a task needs neither details nor Todoist', () => {
	assert.equal(agentPrompt(NOTE, 8), 'Another task');
});

test('from a detail, the task it belongs to is found', () => {
	for (const line of [2, 3]) assert.equal(agentPrompt(NOTE, line), agentPrompt(NOTE, 1));
	assert.match(agentPrompt(NOTE, 6), /^Add a test\n\n- twenty times in a row\n/);
});

test('elsewhere there is no task', () => {
	for (const line of [0, 7]) assert.equal(agentPrompt(NOTE, line), undefined);
	assert.equal(agentPrompt([...NOTE, 'A paragraph'], NOTE.length), undefined);
	assert.equal(agentPrompt(['- [ ] '], 0), undefined);
});

test('folders on an SSH host, on this computer, and URIs', () => {
	const cases = {
		'devbox:/home/me/repos': 'vscode-remote://ssh-remote+devbox/home/me/repos',
		'me@host.example.org:/srv/a b#c': 'vscode-remote://ssh-remote+me@host.example.org/srv/a%20b%23c',
		'/Users/me/repos': 'file:///Users/me/repos',
		'vscode-remote://tunnel+box/home/me': 'vscode-remote://tunnel+box/home/me',
	};
	for (const [folder, uri] of Object.entries(cases)) assert.equal(workspaceUri(folder), uri);
	for (const folder of ['', 'devbox', 'devbox:', 'devbox:~/repos', 'repos/mine']) assert.equal(workspaceUri(folder), undefined, folder);
});

test('everything reaches VS Code as it was', () => {
	const prompt = 'Fix A & B: 50% + C#?\n\n- größer = "besser" 📏 %20';
	const workspace = 'vscode-remote://ssh-remote+devbox/srv/a%20b%23c';
	assert.deepEqual(received(agentLink(prompt, workspace)), { prompt, workspace });
});
