// Unit tests for reading and changing task lines (src/data/taskLine.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { changeTaskLine, fieldsFromTodoist, findParentId, linkTaskLine, parseTaskLine } from '../.build/data/taskLine.mjs';

const LINE = '\t- [ ] Buy milk 📅 2026-09-01 !!4 #errands [link](todoist://task?id=abc1) #todoist %%[todoist_id:: abc1]%%';

test('reads every field of a line', () => {
	assert.deepEqual(parseTaskLine(LINE), {
		id: 'abc1',
		tagged: true,
		title: 'Buy milk',
		fields: { content: 'Buy milk', due: '2026-09-01', priority: 4, labels: ['errands'], checked: false },
	});
	assert.equal(parseTaskLine('- [X] Done #todoist').fields.checked, true);
	assert.equal(parseTaskLine('- [ ] Urgent !!3').fields.priority, 3);
	assert.equal(parseTaskLine('- [ ] Urgent !!3').title, 'Urgent');
});

test('only task lines are tasks, and only the exact tag counts', () => {
	for (const line of ['', 'text #todoist', '- bullet #todoist', '- [-] cancelled #todoist']) {
		assert.equal(parseTaskLine(line), undefined, line);
	}
	assert.equal(parseTaskLine('- [ ] x #todoist-ideas').tagged, false);
});

test('tags may use any letters', () => {
	assert.deepEqual(parseTaskLine('- [ ] Prüfen #büro #家 #work/admin').fields.labels, ['büro', 'work/admin', '家']);
});

test('changes one field and leaves the rest of the line alone', () => {
	const expected = {
		'{"checked":true}': LINE.replace('[ ]', '[x]'),
		'{"content":"Buy $& tea"}': LINE.replace('milk', () => '$& tea').replace('Buy milk', 'Buy'),
		'{"due":"2027-01-02"}': LINE.replace('2026-09-01', '2027-01-02'),
		'{"due":""}': LINE.replace(' 📅 2026-09-01', ''),
		'{"priority":1}': LINE.replace(' !!4', ''),
		'{"priority":2}': LINE.replace(' !!4', '').replace(' #todoist', ' !!2 #todoist'),
		'{"labels":["home"]}': LINE.replace(' #errands', '').replace(' #todoist', ' #home #todoist'),
	};
	for (const [changes, line] of Object.entries(expected)) {
		assert.equal(changeTaskLine(LINE, JSON.parse(changes)), line, changes);
	}
});

test('a line that was written reads back as what was written', () => {
	for (const line of [LINE, '- [ ] Bare #todoist %%[todoist_id:: x]%%']) {
		const fields = { content: 'New title', due: '2027-01-02', priority: 3, labels: ['a', 'b'], checked: true };
		assert.deepEqual(parseTaskLine(changeTaskLine(line, fields)).fields, fields);
	}
});

test('compares with Todoist in a common form', () => {
	const fields = fieldsFromTodoist({ content: 'Fix  `foo`', due: { date: '2026-09-01T10:00:00' }, labels: ['at home', 'todoist'], priority: 1 });
	assert.deepEqual(fields, { content: 'Fix foo', due: '2026-09-01', priority: 1, labels: ['at-home'], checked: false });
	assert.deepEqual(parseTaskLine('- [ ] Fix `foo` 📅 2026-09-01 #at-home #todoist').fields, fields);
});

test('links a new task, adding the tag if needed', () => {
	assert.equal(
		linkTaskLine('- [ ] Buy milk', 'abc1', true),
		'- [ ] Buy milk [link](todoist://task?id=abc1) #todoist %%[todoist_id:: abc1]%%'
	);
	assert.equal(
		linkTaskLine('- [ ] Buy milk #todoist #home', 'abc1', false),
		'- [ ] Buy milk [link](https://app.todoist.com/app/task/abc1) #todoist #home %%[todoist_id:: abc1]%%'
	);
});

test('finds the parent of an indented task', () => {
	const parent = '- [ ] Parent %%[todoist_id:: p1]%%';
	assert.equal(findParentId([parent, '\t- [ ] Sibling %%[todoist_id:: s1]%%', '\t- [ ] Child'], 2), 'p1');
	assert.equal(findParentId([parent, '    - [ ] Child'], 1), 'p1');
	assert.equal(findParentId([parent, '- [ ] Not a child'], 1), undefined);
	assert.equal(findParentId([parent, '', '\t- [ ] Separate'], 2), undefined);
});
