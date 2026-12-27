import type { DataAdapter } from 'obsidian';

import type { PluginSettings } from '../settings/schema';
import { DEFAULT_STORAGE_DIR, ensureFolder, filesIn, keepNewest, timestamp } from './files';
import { containsCredentials, redactCredentials } from './redactCredentials';

const MAX_SETTINGS_BACKUPS = 5;
const MAX_BACKUPS_PER_NOTE = 100;

/** Copies of notes, settings and Todoist data, kept in a folder of the vault. */
export class Backups {
	constructor(private adapter: DataAdapter, private settings: () => PluginSettings) {}

	async note(path: string, text: string): Promise<void> {
		const name = path.replace(/[/\\]/g, '_');
		await this.write('files', `${name}-${timestamp()}.md.bak`, text);
		const older = (await filesIn(this.adapter, this.folder('files')))
			.filter((file) => file.startsWith(`${this.folder('files')}/${name}-`));
		await keepNewest(this.adapter, older, MAX_BACKUPS_PER_NOTE);
	}

	/** @returns the path of the backup. */
	async todoist(data: unknown): Promise<string> {
		return this.write('todoist', `todoist-data-backup-${timestamp()}.json`, redactCredentials(JSON.stringify(data))!);
	}

	async dataJson(json: string): Promise<void> {
		const redacted = redactCredentials(json);
		if (redacted === undefined) return;
		await this.write('settings', `settings-${timestamp()}.json`, redacted);
		await keepNewest(this.adapter, await this.settingsBackups(), MAX_SETTINGS_BACKUPS);
	}

	/** Backups of data.json, newest first. */
	async settingsBackups(): Promise<string[]> {
		const files = await filesIn(this.adapter, this.folder('settings'));
		return files.filter((path) => /\/settings-[\d-]+\.json$/.test(path)).sort().reverse();
	}

	/**
	 * Earlier versions copied the API token into every backup. Remove it from those
	 * still around, including in the hidden folder that was used at first.
	 */
	async removeCredentials(): Promise<number> {
		const roots = new Set([this.settings().storageDirectory, DEFAULT_STORAGE_DIR, `.${DEFAULT_STORAGE_DIR}`]);
		let cleaned = 0;
		for (const root of roots) {
			for (const kind of ['settings', 'todoist']) {
				for (const path of await filesIn(this.adapter, `${root}/backups/${kind}`)) {
					if (!/\.(json|tmp)$/.test(path)) continue;
					const text = await this.adapter.read(path);
					if (!containsCredentials(text)) continue;
					const redacted = redactCredentials(text);
					if (redacted === undefined) {
						console.warn('[Todoist Sync] Unreadable backup may contain your API token, please delete it:', path);
						continue;
					}
					await this.adapter.write(path, redacted);
					cleaned++;
				}
			}
		}
		return cleaned;
	}

	private folder(kind: 'files' | 'settings' | 'todoist'): string {
		return `${this.settings().storageDirectory}/backups/${kind}`;
	}

	private async write(kind: 'files' | 'settings' | 'todoist', name: string, text: string): Promise<string> {
		await ensureFolder(this.adapter, this.folder(kind));
		const path = `${this.folder(kind)}/${name}`;
		await this.adapter.write(path, text);
		return path;
	}
}
