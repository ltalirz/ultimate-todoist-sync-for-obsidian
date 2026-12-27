import type { DataAdapter } from 'obsidian';

import type { PluginSettings } from '../settings/schema';
import { ensureFolder } from './files';

export type SyncDirection = 'obsidian→todoist' | 'todoist→obsidian';

export interface LogEntry {
	timestamp: number;
	action: string;
	details: string;
	filePath?: string;
	taskId?: string;
	direction?: SyncDirection;
}

const MAX_IN_MEMORY = 500;
const MAX_FILE_SIZE = 1024 * 1024;

/** What the sync did, for the log viewer. */
export class Log {
	private recent: LogEntry[] = [];
	private unsaved: LogEntry[] = [];

	constructor(private adapter: DataAdapter, private settings: () => PluginSettings) {}

	add(action: string, details: string, filePath?: string, taskId?: string, direction?: SyncDirection): void {
		if (!this.settings().enableLog) return;
		const entry = { timestamp: Date.now(), action, details, filePath, taskId, direction };
		this.recent = [...this.recent, entry].slice(-MAX_IN_MEMORY);
		this.unsaved.push(entry);
	}

	get entries(): LogEntry[] {
		return this.recent;
	}

	async load(): Promise<void> {
		this.recent = (await this.read()).slice(-MAX_IN_MEMORY);
	}

	async flush(): Promise<void> {
		if (this.unsaved.length === 0) return;
		const entries = [...await this.read(), ...this.unsaved.splice(0)];
		let text = JSON.stringify(entries);
		if (text.length > MAX_FILE_SIZE) text = JSON.stringify(entries.slice(-Math.floor(entries.length * 0.8)));
		try {
			await ensureFolder(this.adapter, this.folder);
			await this.adapter.write(this.path, text);
		} catch (error) {
			console.error('[Todoist Sync] Could not write the log:', error);
		}
	}

	async clear(): Promise<void> {
		this.recent = [];
		this.unsaved = [];
		if (await this.adapter.exists(this.path)) await this.adapter.write(this.path, '[]');
	}

	private get folder(): string {
		return `${this.settings().storageDirectory}/logs`;
	}

	private get path(): string {
		return `${this.folder}/todoist-sync-logs.json`;
	}

	private async read(): Promise<LogEntry[]> {
		try {
			const entries = JSON.parse(await this.adapter.read(this.path));
			return Array.isArray(entries) ? entries : [];
		} catch {
			return [];
		}
	}
}
