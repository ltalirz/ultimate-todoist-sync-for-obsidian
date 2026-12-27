import { TFile } from 'obsidian';

import UltimateTodoistSyncForObsidian from '../../main';

export class SyncScheduler {
	private plugin: UltimateTodoistSyncForObsidian;
	private inProgress = false;

	/**
	 * Pause between the pull and push phases, so vault writes from the pull are
	 * visible to the push. Only applied when the pull actually wrote something.
	 */
	private static readonly PULL_SETTLE_MS = 500;

	/**
	 * How many "was this completed or deleted?" lookups one pass may make. Each is
	 * its own request, made while holding the sync lock; the rest wait a pass.
	 */
	private static readonly MAX_COMPLETION_LOOKUPS = 40;

	/**
	 * Notes seen to hold nothing to sync, with the state they were in at the time.
	 * Until that changes there is no need to open them again. Most notes in a vault
	 * are in here, which is what keeps an idle pass cheap.
	 */
	private quietNotes = new Map<string, string>();

	constructor(plugin: UltimateTodoistSyncForObsidian) {
		this.plugin = plugin;
	}

	async run(): Promise<void> {
		if (this.inProgress) {
			this.plugin.debugLog('Scheduled sync already in progress, skipping');
			return;
		}
		if (!await this.plugin.checkModuleClass()) return;

		this.inProgress = true;
		this.plugin.todoistSyncAPI?.limitCompletionLookups(SyncScheduler.MAX_COMPLETION_LOOKUPS);
		this.plugin.debugLog('Todoist scheduled synchronization task started at', new Date().toLocaleString());

		try {
			// Periodic full sync: every 24h, reset sync_token to force full sync
			const FULL_SYNC_INTERVAL = 24 * 60 * 60 * 1000;
			const lastFullSync = this.plugin.settings.lastFullSyncTime || 0;
			if (Date.now() - lastFullSync > FULL_SYNC_INTERVAL) {
				this.plugin.debugLog('Periodic full sync triggered');
				try {
					await this.plugin.todoistSyncAPI?.initializeSync();
					await this.plugin.safeSettings?.update({ lastFullSyncTime: Date.now() }, true);
				} catch (error) {
					console.error('[Scheduler] Periodic full sync failed:', error);
				}
			}

			let pulledCount = 0;
			await this.plugin.syncLockManager.run('todoistToObsidian', async () => {
				pulledCount = await this.plugin.todoistToObsidian!.syncTodoistToObsidian();
			});

			// The push compares against Todoist's state, so it needs a current copy
			// even when nothing is pulled into the vault.
			const { syncEnabled, obsidianToTodoistEnabled, todoistToObsidianEnabled } = this.plugin.settings;
			if (syncEnabled && obsidianToTodoistEnabled && !todoistToObsidianEnabled) {
				await this.plugin.todoistSyncAPI?.incrementalSync().catch((error) => {
					console.error('[Scheduler] Could not refresh Todoist data:', error);
				});
			}

			await this.plugin.saveSettings();

			// Let vault writes from the pull settle before the push phase reads
			// those files back. This used to be an unconditional 5s wait, which was
			// the single largest cost of a sync pass even when the pull wrote
			// nothing — and it is only needed when it did write.
			if (pulledCount > 0) {
				await new Promise(resolve => setTimeout(resolve, SyncScheduler.PULL_SETTLE_MS));
			}

			const filesToSync = this.getUniqueFiles();

			if (this.plugin.settings.debugMode) {
				this.plugin.debugLog('Files to sync:', filesToSync);
			}

			const linkedTasks = this.getLinkedTasksByFile();
			for (const fileKey of filesToSync) {
				await this.plugin.syncLockManager.run('obsidianToTodoist', async () => {
					await this.pushFile(fileKey, linkedTasks.get(fileKey) ?? []);
				});
			}
		} catch (error) {
			console.error('An error occurred during scheduled sync:', error);
		} finally {
			this.plugin.todoistSyncAPI?.limitCompletionLookups(Infinity);
			try {
				await this.plugin.logOperation?.flushToFile();
			} catch (error) {
				console.error('An error occurred in flushToFile:', error);
			}
			this.inProgress = false;
			this.plugin.debugLog('Todoist scheduled synchronization task completed at', new Date().toLocaleString());
		}
	}

	/** Push one note's changes, opening it only if it may contain any. */
	private async pushFile(path: string, linkedTaskIds: string[]): Promise<void> {
		const file = this.plugin.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return;

		const state = `${file.stat.mtime}:${this.plugin.settings.enableFullVaultSync}`;
		if (linkedTaskIds.length === 0 && this.quietNotes.get(path) === state) return;

		const push = this.plugin.obsidianToTodoist!;
		const content = await this.plugin.fileOperation!.readLiveFileContent(path);
		const hasNewTask = content.split('\n').some((line) => this.isNewTaskLine(line));

		if (hasNewTask) await push.fullTextNewTaskCheck(path);
		if (linkedTaskIds.some((id) => !content.includes(id))) await push.deletedTaskCheck(path);
		if (linkedTaskIds.length > 0) {
			// Creating tasks rewrote the note, so what was read above is out of date.
			await push.fullTextModifiedTaskCheck(path, hasNewTask ? undefined : content);
		}

		if (!hasNewTask && linkedTaskIds.length === 0) this.quietNotes.set(path, state);
		else this.quietNotes.delete(path);
	}

	private isNewTaskLine(line: string): boolean {
		const parser = this.plugin.taskParser!;
		if (parser.hasTodoistId(line)) return false;
		if (parser.hasTodoistTag(line)) return true;
		return this.plugin.settings.enableFullVaultSync
			&& parser.isMarkdownTask(line)
			&& parser.getTaskContentFromLineText(line) !== '';
	}

	/** Tasks still being synced, by note. Settled ones need no further attention. */
	private getLinkedTasksByFile(): Map<string, string[]> {
		const byFile = new Map<string, string[]>();
		for (const [taskId, { filePath, syncEnabled }] of Object.entries(this.plugin.settings.taskFileMapping)) {
			if (syncEnabled === false) continue;
			const ids = byFile.get(filePath);
			if (ids) ids.push(taskId);
			else byFile.set(filePath, [taskId]);
		}
		return byFile;
	}

	private getUniqueFiles(): string[] {
		const seen = new Set<string>();
		for (const entry of Object.values(this.plugin.settings.taskFileMapping)) {
			seen.add(entry.filePath);
		}

		// Full Vault Sync: include all vault .md files not yet in taskFileMapping
		if (this.plugin.settings.enableFullVaultSync && this.plugin.fileOperation) {
			for (const file of this.plugin.app.vault.getMarkdownFiles()) {
				if (this.plugin.fileOperation.isFileExcludedFromSync(file.path)) continue;
				seen.add(file.path);
			}
		}

		return Array.from(seen);
	}
}
