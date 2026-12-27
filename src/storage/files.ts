import type { DataAdapter } from 'obsidian';

export const DEFAULT_STORAGE_DIR = 'ultimate-todoist-sync';

/** Local time for file names, so that sorting by name sorts by time. */
export function timestamp(): string {
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
		+ `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export async function ensureFolder(adapter: DataAdapter, path: string): Promise<void> {
	const parts = path.split('/');
	for (let i = 1; i <= parts.length; i++) {
		const folder = parts.slice(0, i).join('/');
		if (!await adapter.exists(folder)) await adapter.mkdir(folder);
	}
}

export async function filesIn(adapter: DataAdapter, folder: string): Promise<string[]> {
	return await adapter.exists(folder) ? (await adapter.list(folder)).files : [];
}

/** Delete all but the newest of these files, which must carry a timestamp(). */
export async function keepNewest(adapter: DataAdapter, paths: string[], count: number): Promise<void> {
	for (const path of [...paths].sort().reverse().slice(count)) await adapter.remove(path);
}
