import type { DataAdapter } from 'obsidian';

import type { Backups } from '../storage/backups';
import { defaultSettings, isUsable, type PluginSettings, readSettings } from './schema';

const SAVE_DELAY_MS = 1200;
const BACKUP_INTERVAL_MS = 5 * 60 * 1000;

/** Loads and saves data.json, and keeps backups to recover it from. */
export class SettingsStore {
	private settings = defaultSettings();
	private saved = '';
	private queue: Promise<unknown> = Promise.resolve();
	private timer: number | undefined;
	private lastBackupAt = 0;

	constructor(private adapter: DataAdapter, private path: string, private backups: Backups) {}

	get current(): PluginSettings {
		return this.settings;
	}

	/**
	 * @returns what happened. After 'failed' the file is damaged and nothing could
	 * replace it, so it must not be written to.
	 */
	async load(): Promise<'loaded' | 'recovered' | 'failed'> {
		// Left behind if Obsidian quit halfway through a save; then it is complete.
		const unfinished = parse(await this.readFile(this.tempPath));
		const text = await this.readFile(this.path);
		if (text === undefined && !unfinished) return 'loaded';

		const data = unfinished ?? parse(text);
		if (data) {
			// Finish what was interrupted, too.
			this.saved = unfinished ? '' : text!;
			this.settings = readSettings(data);
			if (!(Number(data.schemaVersion) >= this.settings.schemaVersion)) await this.backup();
			await this.save();
			return 'loaded';
		}
		return await this.restoreLatestBackup(text) ? 'recovered' : 'failed';
	}

	/** Change settings. They are written shortly after, or with the next save(). */
	update(changes: Partial<PluginSettings>): void {
		Object.assign(this.settings, changes);
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.save(), SAVE_DELAY_MS);
	}

	/** Write data.json, if anything has changed. */
	save(): Promise<boolean> {
		window.clearTimeout(this.timer);
		return this.inTurn(async () => {
			const text = JSON.stringify(this.settings, null, 2);
			if (text === this.saved) return true;
			try {
				if (Date.now() - this.lastBackupAt > BACKUP_INTERVAL_MS) await this.backup();
				await this.adapter.write(this.tempPath, text);
				await this.adapter.write(this.path, text);
				await this.adapter.remove(this.tempPath);
				this.saved = text;
				return true;
			} catch (error) {
				console.error('[Todoist Sync] Could not save settings:', error);
				return false;
			}
		});
	}

	/** Back up data.json as it is on disk. */
	async backup(): Promise<boolean> {
		this.lastBackupAt = Date.now();
		try {
			const text = await this.readFile(this.path);
			if (text) await this.backups.dataJson(text);
			return text !== undefined;
		} catch (error) {
			console.error('[Todoist Sync] Could not back up settings:', error);
			return false;
		}
	}

	/** @param damaged the text of data.json if it cannot be parsed */
	async restoreLatestBackup(damaged?: string): Promise<boolean> {
		// Backups carry no token, so keep the one in use. It can usually still be read
		// out of a damaged file.
		const token = this.settings.todoistAPIToken || damaged?.match(/"todoistAPIToken"\s*:\s*"(\w+)"/)?.[1] || '';
		for (const path of await this.backups.settingsBackups()) {
			const data = parse(await this.readFile(path), token);
			if (!data) continue;
			this.settings = readSettings(data);
			return this.save();
		}
		return false;
	}

	async reset(): Promise<void> {
		await this.backup();
		this.settings = defaultSettings();
		await this.save();
	}

	private get tempPath(): string {
		return `${this.path}.tmp`;
	}

	private async readFile(path: string): Promise<string | undefined> {
		return await this.adapter.exists(path) ? this.adapter.read(path) : undefined;
	}

	private inTurn<T>(action: () => Promise<T>): Promise<T> {
		const result = this.queue.then(action);
		this.queue = result.catch(() => undefined);
		return result;
	}
}

/** @param token to add to a backup, which has none */
function parse(text: string | undefined, token?: string): Record<string, unknown> | undefined {
	try {
		const data = JSON.parse(text ?? '');
		const complete = token === undefined ? data : { ...data, todoistAPIToken: token };
		return isUsable(complete) ? complete : undefined;
	} catch {
		return undefined;
	}
}
