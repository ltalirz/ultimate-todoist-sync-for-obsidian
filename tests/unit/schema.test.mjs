// Unit tests for reading data.json (src/settings/schema.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { defaultSettings, isUsable, readSettings } from '../.build/settings/schema.mjs';

test('settings of version 1 are carried over', () => {
	const settings = readSettings({
		schemaVersion: 1,
		todoistAPIToken: 'abc',
		conflictResolutionStrategy: 'manual',
		obsidianToTodoistScope: 'create-and-complete',
		syncDataCache: { items: [] },
		fileMetadata: { 'A.md': { defaultProjectId: 'p1' } },
		taskFileMapping: {
			open: { filePath: 'A.md', status: 'active', syncEnabled: true, updated_at: 'x', note_count: 2 },
			finished: { filePath: 'A.md', status: 'nonActive', syncEnabled: false },
			blocked: { filePath: 'B.md', status: 'conflicted', syncEnabled: false, issues: { a: {} } },
			reported: { filePath: 'B.md', status: 'issue', syncEnabled: false },
			broken: { status: 'active' },
		},
	});
	assert.deepEqual(settings.taskFileMapping, {
		open: { filePath: 'A.md', note_count: 2 },
		finished: { filePath: 'A.md', done: true },
		blocked: { filePath: 'B.md' },
		reported: { filePath: 'B.md' },
	});
	assert.equal(settings.todoistAPIToken, 'abc');
	assert.equal(settings.conflictResolutionStrategy, 'todoist-wins');
	assert.equal(settings.obsidianToTodoistScope, 'create-and-complete');
	assert.equal(settings.todoistToObsidianEnabled, false, 'off unless it was turned on');
	assert.deepEqual(settings.fileMetadata, { 'A.md': { defaultProjectId: 'p1' } });
	assert.ok(!('syncDataCache' in settings));
});

test('a deliberate choice is kept', () => {
	const old = { todoistAPIToken: 'abc', conflictResolutionStrategy: 'obsidian-wins', todoistToObsidianEnabled: true };
	const settings = readSettings(old);
	assert.equal(settings.conflictResolutionStrategy, 'obsidian-wins');
	assert.equal(settings.todoistToObsidianEnabled, true);
});

test('current settings are read back unchanged', () => {
	const settings = { ...defaultSettings(), todoistAPIToken: 'abc', taskFileMapping: { a: { filePath: 'A.md', done: true } } };
	assert.deepEqual(readSettings(JSON.parse(JSON.stringify(settings))), settings);
});

test('recognises what cannot be data.json', () => {
	for (const data of [null, [], 'text', {}, { some: 'thing' }]) assert.equal(isUsable(data), false);
});
