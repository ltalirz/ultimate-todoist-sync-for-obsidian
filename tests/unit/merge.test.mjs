// Unit tests for mergeTask (src/sync/merge.ts): who changed what, and who wins.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { mergeTask } from '../.build/sync/merge.mjs';

const base = { content: 'Buy milk', due: '', priority: 1, labels: [], checked: false };
const merge = (line, todoist, { seen = { line: base, todoist: base }, winner = 'todoist-wins' } = {}) =>
	mergeTask({ ...base, ...line }, { ...base, ...todoist }, seen, winner);

test('nothing to do when both sides agree, whatever they looked like before', () => {
	assert.deepEqual(merge({}, {}), { push: [], pull: [] });
	assert.deepEqual(merge({ due: '2026-09-01' }, { due: '2026-09-01' }), { push: [], pull: [] });
});

test('a change on one side goes to the other', () => {
	assert.deepEqual(merge({ content: 'Buy oat milk' }, {}), { push: ['content'], pull: [] });
	assert.deepEqual(merge({}, { content: 'Buy oat milk' }), { push: [], pull: ['content'] });
	assert.deepEqual(merge({ labels: ['a'] }, { due: '2026-09-01' }), { push: ['labels'], pull: ['due'] });
});

test('if both sides changed a field, the chosen one wins', () => {
	const args = [{ content: 'Buy tea' }, { content: 'Buy coffee' }];
	assert.deepEqual(merge(...args), { push: [], pull: ['content'] });
	assert.deepEqual(merge(...args, { winner: 'obsidian-wins' }), { push: ['content'], pull: [] });
});

test('an old difference that nobody touched is left alone', () => {
	const seen = { line: base, todoist: { ...base, content: 'Buy coffee' } };
	assert.deepEqual(merge({}, { content: 'Buy coffee' }, { seen }), { push: [], pull: [] });
	assert.deepEqual(merge({ content: 'Buy tea' }, { content: 'Buy coffee' }, { seen }), { push: ['content'], pull: [] });
});

test('a difference that was never compared is not taken for an edit in the vault', () => {
	const seen = { line: { checked: false }, todoist: { checked: false } };
	for (const winner of ['todoist-wins', 'obsidian-wins']) {
		assert.deepEqual(merge({ content: 'Old title' }, {}, { seen, winner }), { push: [], pull: ['content'] });
	}
});
