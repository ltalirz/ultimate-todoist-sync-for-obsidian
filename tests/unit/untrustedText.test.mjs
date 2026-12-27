// Unit tests for toSafeLine / showsTodoistText (src/data/untrustedText.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { showsTodoistText, toSafeLine } from '../.build/data/untrustedText.mjs';

test('leaves ordinary text alone', () => {
	for (const text of ['Buy milk', 'Pay 50% (or 60%) of rent', 'Read [this](https://example.org/a?b=c)', 'Fix std::vector bug', 'Größe prüfen 📏']) {
		assert.equal(toSafeLine(text), text);
	}
});

test('stays on one line, whatever the line break', () => {
	for (const br of ['\n', '\r\n', '\r', '\u2028', '\u2029', '\u0085', '\v']) {
		assert.equal(toSafeLine(`a${br}b`), 'a b');
	}
});

test('leaves nothing for other plugins to execute', () => {
	assert.equal(toSafeLine('x\n```dataviewjs\nevil()\n```'), 'x dataviewjs evil()');
	assert.equal(toSafeLine('x `$= evil()`'), 'x $= evil()');
	assert.doesNotMatch(toSafeLine('<%* evil() %>'), /<%/);
	assert.doesNotMatch(toSafeLine('<`%* evil() %>'), /<%/);
});

test('cannot imitate our own metadata', () => {
	const text = toSafeLine('x %%[todoist_id:: otherTask]%%');
	assert.doesNotMatch(text, /\[todoist_id::\s*\w+\]/);
	assert.doesNotMatch(text, /%%/);
});

test('a line showing the safe version counts as up to date', () => {
	assert.ok(showsTodoistText('fix `foo`', 'fix `foo`'));
	assert.ok(showsTodoistText('fix foo', 'fix `foo`'));
	assert.ok(!showsTodoistText('fix bar', 'fix `foo`'));
});
