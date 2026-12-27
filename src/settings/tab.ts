import { type App, Notice, PluginSettingTab, Setting, type TextComponent } from 'obsidian';

import type UltimateTodoistSync from '../../main';
import { ExcludedFoldersModal, LogViewerModal } from '../ui/modals';
import type { PluginSettings } from './schema';

type KeysOfType<T> = { [K in keyof PluginSettings]: PluginSettings[K] extends T ? K : never }[keyof PluginSettings];

const MIN_INTERVAL = 20;

export class TodoistSyncSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: UltimateTodoistSync) {
		super(app, plugin);
	}

	display(): void {
		this.containerEl.empty();
		this.containerEl.createEl('h2', { text: 'Ultimate Todoist Sync Settings', cls: 'uts-settings-title' });
		this.showConnection();
		this.showSync();
		this.showAgents();
		this.showDevice();
		this.showTools();
		this.showBackups();
	}

	hide(): void {
		void this.plugin.saveSettings();
	}

	private showConnection(): void {
		let input: TextComponent;
		this.heading('Todoist account');
		this.addSetting('API token', 'From Todoist: Settings → Integrations → Developer.')
			.addText((text) => {
				input = text.setPlaceholder('Enter your API token').setValue(this.plugin.settings.todoistAPIToken);
				input.inputEl.type = 'password';
			})
			.addExtraButton((button) => button.setIcon('eye').setTooltip('Show or hide').onClick(() => {
				input.inputEl.type = input.inputEl.type === 'password' ? 'text' : 'password';
			}))
			.addButton((button) => button.setButtonText('Connect').onClick(async () => {
				button.setButtonText('Connecting...').setDisabled(true);
				this.plugin.updateSettings({ todoistAPIToken: input.getValue().trim() });
				try {
					await this.plugin.connect();
					new Notice('Connected to Todoist.');
				} catch (error) {
					new Notice(`Could not connect: ${(error as Error).message}`);
				}
				this.display();
			}));
	}

	private showSync(): void {
		const { settings, todoist } = this.plugin;
		this.heading('Sync');
		this.toggle('syncEnabled', 'Enable sync', 'Master switch.');

		let interval: TextComponent;
		this.addSetting('Sync interval', `In seconds, at least ${MIN_INTERVAL}. Edits in Obsidian are also synced shortly after you stop typing.`)
			.addText((text) => {
				interval = text.setValue(String(settings.automaticSynchronizationInterval));
				interval.inputEl.type = 'number';
			})
			.addButton((button) => button.setButtonText('Apply').onClick(() => {
				const seconds = Number(interval.getValue());
				if (!Number.isInteger(seconds) || seconds < MIN_INTERVAL) {
					new Notice(`Please enter a whole number of at least ${MIN_INTERVAL}.`);
					return;
				}
				this.plugin.updateSettings({ automaticSynchronizationInterval: seconds });
				this.plugin.restartTimer();
				new Notice('Sync interval updated.');
			}));

		this.addSetting('Default project', 'Where new tasks go. A tag named like a project overrides it.').addDropdown((dropdown) => {
			const { defaultProjectId, defaultProjectName } = settings;
			dropdown.addOption(defaultProjectId, defaultProjectName);
			for (const { id, name } of todoist.projects) dropdown.addOption(id, name);
			dropdown.setValue(defaultProjectId).onChange((id) => this.plugin.updateSettings({
				defaultProjectId: id,
				defaultProjectName: todoist.projects.find((project) => project.id === id)?.name ?? defaultProjectName,
			}));
		});

		this.toggle('enableFullVaultSync', 'Full vault sync', 'Sync every task in the vault, not just those with #todoist.');
		this.showExcludedFolders();
		this.toggle('useAppURI', 'Link to the Todoist app', 'Off: link to the Todoist website.');

		this.heading('Obsidian → Todoist');
		this.toggle('obsidianToTodoistEnabled', 'Send changes to Todoist', 'New tasks, completion, and what you choose below.');
		this.choice('obsidianToTodoistScope', 'What to send', 'With everything, removing a line also deletes its task.', {
			full: 'Everything',
			'create-and-complete': 'New tasks and completion only',
		});

		this.heading('Todoist → Obsidian');
		this.toggle('todoistToObsidianEnabled', 'Bring changes to the vault', 'Completion, due date, and what you choose below.');
		this.choice('todoistToObsidianScope', 'What to bring', 'With everything, comments are added below the task.', {
			status: 'Completion and due date only',
			full: 'Everything',
		});
		this.choice('conflictResolutionStrategy', 'If both sides changed', 'Applies to each field of a task separately.', {
			'todoist-wins': 'Todoist wins',
			'obsidian-wins': 'Obsidian wins',
		});
	}

	private showExcludedFolders(): void {
		const { excludedFolders } = this.plugin.settings;
		const setting = this.addSetting('Excluded folders', excludedFolders.length === 0 ? 'None.' : '')
			.addButton((button) => button.setButtonText('Configure').onClick(() => {
				new ExcludedFoldersModal(this.app, this.plugin, (folders) => {
					this.plugin.updateSettings({ excludedFolders: folders });
					this.display();
				}).open();
			}));
		if (excludedFolders.length === 0) return;
		const list = setting.settingEl.createDiv({ cls: 'uts-excluded-folders-summary' });
		for (const folder of excludedFolders) list.createDiv({ text: folder, cls: 'uts-excluded-folders-summary-item' });
	}

	private showAgents(): void {
		this.heading('VS Code agents');
		this.addSetting('Agent folder', 'Where agents start on a task: host:/path for an SSH host, or /path on this computer. Can be a folder with several repositories.')
			.addText((text) => text
				.setPlaceholder('devbox:/home/me/repos')
				.setValue(this.plugin.settings.agentWorkspace)
				.onChange((value) => this.plugin.updateSettings({ agentWorkspace: value.trim() })));
	}

	private showDevice(): void {
		const isPrimary = this.plugin.isPrimaryDevice();
		this.heading('Device');
		this.addSetting('Primary device', isPrimary
			? 'This device syncs with Todoist. Others sharing the vault do not.'
			: 'Another device syncs with Todoist. This one does not.')
			.addButton((button) => button.setButtonText('Use this device').setDisabled(isPrimary).onClick(() => {
				this.plugin.updateSettings({ primaryDeviceId: this.plugin.deviceId });
				new Notice('This device is now the primary one. Please reload the plugin.');
				this.display();
			}));
	}

	private showTools(): void {
		this.heading('Tools');
		this.button('Sync now', 'Without waiting for the next interval.', 'Sync', () => this.plugin.sync.run());
		this.toggle('enableLog', 'Keep a log', 'Of what was changed, where and when.');
		this.button('Log', '', 'View', () => new LogViewerModal(this.app, this.plugin).open());
	}

	private showBackups(): void {
		const { store, backups } = this.plugin;
		this.heading('Backups');
		this.showStorageDirectory();
		this.button('Back up Todoist', 'Save everything in your Todoist account to the vault.', 'Back up', () => this.plugin.backUpTodoist());
		this.button('Back up settings', 'Also done automatically.', 'Back up', async () => {
			await this.plugin.saveSettings();
			new Notice(await store.backup() ? 'Settings backed up.' : 'Backup failed.');
		});
		this.button('Restore settings', 'From the latest backup.', 'Restore', async () => {
			const [latest] = await backups.settingsBackups();
			if (!latest || !confirm(`Restore the settings from ${latest}?`)) return;
			new Notice(await store.restoreLatestBackup() ? 'Settings restored.' : 'Restore failed.');
			this.display();
		});
		this.button('Reset settings', 'Including the API token and which notes tasks are in.', 'Reset', async () => {
			if (!confirm('Reset all settings to their defaults?')) return;
			await store.reset();
			new Notice('Settings reset. Please reload the plugin.');
			this.display();
		}).settingEl.querySelector('button')?.addClass('mod-warning');
	}

	private showStorageDirectory(): void {
		let input: TextComponent;
		this.addSetting('Storage folder', 'Where logs and backups are kept in the vault.')
			.addText((text) => {
				input = text.setValue(this.plugin.settings.storageDirectory);
			})
			.addButton((button) => button.setButtonText('Move').onClick(async () => {
				const { adapter } = this.app.vault;
				const from = this.plugin.settings.storageDirectory;
				const to = input.getValue().trim().replace(/^\/+|\/+$/g, '');
				if (!to || to === from) return;
				if (await adapter.exists(to)) {
					new Notice(`"${to}" already exists. Please choose a new folder.`);
					return;
				}
				if (await adapter.exists(from)) await adapter.rename(from, to);
				this.plugin.updateSettings({ storageDirectory: to });
				new Notice(`Moved to "${to}".`);
			}));
	}

	private heading(text: string): void {
		this.containerEl.createEl('h3', { text, cls: 'uts-section-heading' });
	}

	private addSetting(name: string, description: string): Setting {
		return new Setting(this.containerEl).setName(name).setDesc(description);
	}

	private button(name: string, description: string, label: string, action: () => unknown): Setting {
		return this.addSetting(name, description).addButton((button) => button.setButtonText(label).onClick(async () => {
			button.setDisabled(true);
			await action();
			button.setDisabled(false);
		}));
	}

	private toggle(key: KeysOfType<boolean>, name: string, description: string): void {
		this.addSetting(name, description).addToggle((toggle) => toggle
			.setValue(this.plugin.settings[key])
			.onChange((value) => this.plugin.updateSettings({ [key]: value })));
	}

	private choice(key: KeysOfType<string>, name: string, description: string, options: Record<string, string>): void {
		this.addSetting(name, description).addDropdown((dropdown) => dropdown
			.addOptions(options)
			.setValue(this.plugin.settings[key])
			.onChange((value) => this.plugin.updateSettings({ [key]: value })));
	}
}
