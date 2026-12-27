// Unit tests for redactCredentials (src/storage/redactCredentials.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { containsCredentials, redactCredentials } from '../.build/storage/redactCredentials.mjs';

const settings = JSON.stringify({
	todoistAPIToken: 'SECRET',
	todoistApiToken: 'SECRET',
	syncDataCache: {
		sync_token: 'keep-me',
		user: { id: '1', token: 'SECRET', websocket_url: 'wss://ws.example/?t=SECRET' },
	},
	taskFileMapping: { abc: { filePath: 'A.md' } },
});

test('removes every copy of the token and nothing else', () => {
	const redacted = redactCredentials(settings);
	assert.doesNotMatch(redacted, /SECRET/);
	assert.deepEqual(JSON.parse(redacted), {
		syncDataCache: { sync_token: 'keep-me', user: { id: '1' } },
		taskFileMapping: { abc: { filePath: 'A.md' } },
	});
});

test('recognises what still needs cleaning', () => {
	assert.ok(containsCredentials(settings));
	assert.ok(!containsCredentials(redactCredentials(settings)));
});

test('refuses broken JSON instead of passing it through', () => {
	assert.equal(redactCredentials('{"todoistAPIToken": "SECRET"'), undefined);
});
