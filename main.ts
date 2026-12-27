import { type Editor, MarkdownView, Notice, Platform, Plugin, TFile } from 'obsidian';

import { agentLink, agentPrompt, workspaceUri } from './src/agents/vscode';
import { TodoistClient } from './src/api/todoist';
import type { PluginSettings } from './src/settings/schema';
import { SettingsStore } from './src/settings/store';
import { TodoistSyncSettingTab } from './src/settings/tab';
import { Backups } from './src/storage/backups';
import { Log } from './src/storage/log';
import { SyncEngine, type SyncHost } from './src/sync/engine';
import { DefaultProjectModal } from './src/ui/modals';
import { getDeviceId } from './src/utils/deviceId';
import { Notes } from './src/vault/notes';

export default class UltimateTodoistSync extends Plugin implements SyncHost {
	store: SettingsStore;
	backups: Backups;
	log: Log;
	notes: Notes;
	todoist: TodoistClient;
	sync: SyncEngine;
	deviceId = '';
	/** Settles once deferred startup, including the first sync, has finished. */
	startupComplete: Promise<void> = Promise.resolve();

	private statusBar: HTMLElement;
	private interval: number | undefined;
	private canSave = false;
	private started = false;
	private unloaded = false;

	get settings(): PluginSettings {
		return this.store.current;
	}

	async onload(): Promise<void> {
		const { adapter, configDir } = this.app.vault;
		const pluginDir = this.manifest.dir ?? `${configDir}/plugins/${this.manifest.id}`;
		this.backups = new Backups(adapter, () => this.settings);
		this.store = new SettingsStore(adapter, `${pluginDir}/data.json`, this.backups);
		const result = await this.store.load();
		if (result === 'failed') {
			new Notice('Todoist Sync: the settings are damaged and there is no backup to restore. Sync is off; data.json was left as it is.', 0);
			return;
		}
		if (result === 'recovered') new Notice('Todoist Sync: the settings were damaged, and have been restored from a backup.');
		this.canSave = true;

		this.log = new Log(adapter, () => this.settings);
		this.notes = new Notes(this.app, (path, text) => this.backups.note(path, text));
		this.todoist = new TodoistClient(this.settings.todoistAPIToken);
		this.sync = new SyncEngine(this);
		this.deviceId = await getDeviceId(adapter, pluginDir);
		this.statusBar = this.addStatusBarItem();
		this.addSettingTab(new TodoistSyncSettingTab(this.app, this));
		// Needs neither Todoist nor to be the device that syncs.
		if (Platform.isDesktopApp) {
			this.addCommand({
				id: 'open-task-in-vscode-agents',
				name: 'Open task in VS Code agents',
				editorCallback: (editor: Editor) => this.openInAgents(editor),
			});
		}

		if (!this.settings.todoistAPIToken) {
			new Notice('Todoist Sync: please enter your API token in the settings.');
			return;
		}
		// Obsidian waits for onload(), so the network and the vault have to wait for it.
		this.app.workspace.onLayoutReady(() => {
			this.startupComplete = this.start().catch((error) => console.error('[Todoist Sync] Startup failed:', error));
		});
	}

	async onunload(): Promise<void> {
		this.unloaded = true;
		this.sync?.stop();
		await this.log?.flush();
		await this.saveSettings();
	}

	/** Connect with the token in the settings. Throws if Todoist does not accept it. */
	async connect(): Promise<void> {
		const todoist = new TodoistClient(this.settings.todoistAPIToken);
		await todoist.refresh();
		this.todoist = todoist;
		if (this.started) void this.sync.run();
		else this.startupComplete = this.start();
	}

	private async start(): Promise<void> {
		if (this.unloaded) return;
		// The first device to be set up is the one that syncs.
		if (!this.settings.primaryDeviceId) this.updateSettings({ primaryDeviceId: this.deviceId });
		if (!this.isPrimaryDevice()) {
			this.statusBar.setText('📱 Secondary');
			return;
		}
		this.started = true;
		this.registerEvents();
		this.restartTimer();
		await this.log.load();

		if (!this.settings.initialized) await this.backUpTodoist();
		await this.sync.run();
		this.showDefaultProject();

		const cleaned = await this.backups.removeCredentials();
		if (cleaned > 0) {
			new Notice(`Removed your Todoist API token from ${cleaned} old backup file(s). If this vault is shared or in Git, issue a new token in Todoist.`, 0);
		}
	}

	private registerEvents(): void {
		const { workspace, vault } = this.app;
		this.registerEvent(workspace.on('editor-change', (_editor, { file }) => {
			if (file) this.sync.noteEdited(file.path);
		}));
		this.registerDomEvent(document, 'keyup', () => this.sync.cursorMoved());
		this.registerDomEvent(document, 'click', () => this.sync.cursorMoved());
		this.registerEvent(vault.on('modify', (file) => {
			if (file instanceof TFile && file.extension === 'md') this.sync.noteChanged(file.path);
		}));
		this.registerEvent(vault.on('rename', (file, oldPath) => {
			const { [oldPath]: metadata, ...fileMetadata } = this.settings.fileMetadata;
			if (metadata) this.updateSettings({ fileMetadata: { ...fileMetadata, [file.path]: metadata } });
		}));
		this.registerEvent(workspace.on('active-leaf-change', () => this.showDefaultProject()));
		this.addCommand({ id: 'sync-now', name: 'Sync now', callback: () => void this.sync.run() });
		this.addCommand({
			id: 'set-default-project-for-todoist-task-in-the-current-file',
			name: 'Set default project for todoist task in the current file',
			editorCallback: (_editor: Editor, { file }) => {
				if (file) new DefaultProjectModal(this.app, this, file.path).open();
			},
		});
	}

	private openInAgents(editor: Editor): void {
		const workspace = workspaceUri(this.settings.agentWorkspace);
		if (!workspace) {
			new Notice('Todoist Sync: please enter the agent folder in the settings, such as devbox:/home/me/repos.');
			return;
		}
		const prompt = agentPrompt(editor.getValue().split('\n'), editor.getCursor().line);
		if (!prompt) {
			new Notice('Todoist Sync: there is no task at the cursor.');
			return;
		}
		window.open(agentLink(prompt, workspace));
	}

	restartTimer(): void {
		if (!this.started) return;
		window.clearInterval(this.interval);
		this.interval = window.setInterval(() => void this.sync.run(), this.settings.automaticSynchronizationInterval * 1000);
		this.registerInterval(this.interval);
	}

	async backUpTodoist(): Promise<void> {
		try {
			const path = await this.backups.todoist(await this.todoist.exportAll());
			this.updateSettings({ initialized: true });
			new Notice(`Todoist data backed up to ${path}`);
		} catch (error) {
			new Notice(`Could not back up Todoist: ${(error as Error).message}`);
		}
	}

	updateSettings(changes: Partial<PluginSettings>): void {
		this.store.update(changes);
	}

	async saveSettings(): Promise<boolean> {
		return this.canSave && this.store.save();
	}

	isPrimaryDevice(): boolean {
		return this.settings.primaryDeviceId === this.deviceId;
	}

	/** Whether the tasks in this note are none of our business. */
	isExcluded(path: string): boolean {
		// Neither is part of the public API.
		const app = this.app as any;
		const templateFolders = [
			app.internalPlugins?.getPluginById?.('templates')?.instance?.options?.folder,
			app.plugins?.getPlugin?.('templater-obsidian')?.settings?.templates_folder,
		];
		return path.endsWith('.excalidraw.md')
			|| [...this.settings.excludedFolders, ...templateFolders].some((folder) => folder && path.startsWith(`${folder}/`));
	}

	showDefaultProject(): void {
		const path = this.app.workspace.getActiveViewOfType(MarkdownView)?.file?.path;
		this.statusBar.setText(path ? this.defaultProject(path).name : '');
	}

	defaultProject(path: string): { id: string; name: string } {
		const { fileMetadata, defaultProjectId, defaultProjectName } = this.settings;
		const id = fileMetadata[path]?.defaultProjectId ?? defaultProjectId;
		return this.todoist.projects.find((project) => project.id === id) ?? { id, name: defaultProjectName };
	}
}
