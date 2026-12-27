import type { DataAdapter } from 'obsidian';

/**
 * Identifies this device, so that only one of those sharing a vault syncs it. Kept
 * in a file of its own, as data.json may be synced between them.
 */
export async function getDeviceId(adapter: DataAdapter, pluginDir: string): Promise<string> {
	const path = `${pluginDir}/device-id`;
	if (await adapter.exists(path)) return (await adapter.read(path)).trim();
	const id = `obsidian_${hostname()}_${Math.random().toString(36).slice(2, 12)}`;
	await adapter.write(path, id);
	return id;
}

function hostname(): string {
	try {
		return require('os').hostname() || 'unknown';
	} catch {
		return 'mobile';
	}
}
