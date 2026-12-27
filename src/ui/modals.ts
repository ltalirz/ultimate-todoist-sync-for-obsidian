import { type App, Modal, Setting, TFolder } from 'obsidian';

import type UltimateTodoistSync from '../../main';

export class DefaultProjectModal extends Modal {
	constructor(app: App, private plugin: UltimateTodoistSync, private path: string) {
		super(app);
	}

	onOpen(): void {
		const { settings, todoist } = this.plugin;
		const current = this.plugin.defaultProject(this.path);
		this.contentEl.createEl('h5', { text: 'Set default project for todoist tasks in the current file' });
		new Setting(this.contentEl).setName('Default project').addDropdown((dropdown) => {
			dropdown.addOption(current.id, current.name);
			for (const { id, name } of todoist.projects) dropdown.addOption(id, name);
			dropdown.setValue(current.id).onChange((defaultProjectId) => {
				this.plugin.updateSettings({ fileMetadata: { ...settings.fileMetadata, [this.path]: { defaultProjectId } } });
				this.plugin.showDefaultProject();
				this.close();
			});
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export class LogViewerModal extends Modal {
	plugin: UltimateTodoistSync;
	private filterDirection: 'all' | 'obsidian→todoist' | 'todoist→obsidian' = 'all';
	private searchQuery = '';
	private logListEl: HTMLElement;

	constructor(app: App, plugin: UltimateTodoistSync) {
		super(app);
		this.plugin = plugin;
	}

	onOpen() {
		const { contentEl, modalEl } = this;
		contentEl.empty();
		modalEl.style.width = '800px';
		modalEl.style.maxWidth = '90vw';

		contentEl.createEl('h4', { text: 'Sync Logs' });

		// Toolbar
		const toolbar = contentEl.createDiv({ cls: 'log-viewer-toolbar' });
		toolbar.style.cssText = 'display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap;';

		// Search
		const searchInput = toolbar.createEl('input', {
			type: 'text',
			placeholder: 'Search logs…',
		}) as HTMLInputElement;
		searchInput.style.cssText = 'flex:1;min-width:160px;padding:4px 8px;border-radius:4px;border:1px solid var(--background-modifier-border);background:var(--background-primary);color:var(--text-normal);';
		searchInput.addEventListener('input', () => {
			this.searchQuery = searchInput.value.toLowerCase();
			this.renderLogs();
		});

		// Direction filter
		const filterSelect = toolbar.createEl('select') as HTMLSelectElement;
		filterSelect.style.cssText = 'padding:4px 8px;border-radius:4px;border:1px solid var(--background-modifier-border);background:var(--background-primary);color:var(--text-normal);';
		[['all', 'All directions'], ['obsidian→todoist', 'obsidian → todoist'], ['todoist→obsidian', 'todoist → obsidian']]
			.forEach(([val, label]) => {
				const opt = filterSelect.createEl('option', { text: label });
				opt.value = val;
			});
		filterSelect.addEventListener('change', () => {
			this.filterDirection = filterSelect.value as typeof this.filterDirection;
			this.renderLogs();
		});

		// Clear button
		const clearBtn = toolbar.createEl('button', { text: 'Clear Logs' });
		clearBtn.style.cssText = 'padding:4px 10px;border-radius:4px;cursor:pointer;background:var(--interactive-normal);color:var(--text-normal);border:1px solid var(--background-modifier-border);';
		clearBtn.addEventListener('click', () => {
			void this.plugin.log.clear();
			this.renderLogs();
		});

		// Log list container
		this.logListEl = contentEl.createDiv({ cls: 'log-viewer-list' });
		this.logListEl.style.cssText = 'height:500px;overflow-y:auto;font-family:var(--font-monospace);font-size:12px;border:1px solid var(--background-modifier-border);border-radius:4px;padding:8px;background:var(--background-secondary);';

		this.renderLogs();
	}

	private renderLogs() {
		const logs = this.plugin.log.entries;
		this.logListEl.empty();

		const filtered = logs.filter(entry => {
			if (this.filterDirection !== 'all' && entry.direction !== this.filterDirection) return false;
			if (this.searchQuery) {
				const haystack = `${entry.action} ${entry.details} ${entry.filePath || ''} ${entry.taskId || ''}`.toLowerCase();
				if (!haystack.includes(this.searchQuery)) return false;
			}
			return true;
		}).reverse(); // newest first

		if (filtered.length === 0) {
			this.logListEl.createEl('p', { text: 'No logs match the current filter.', cls: 'log-empty' });
			(this.logListEl.querySelector('.log-empty') as HTMLElement).style.cssText = 'color:var(--text-muted);text-align:center;margin-top:40px;';
			return;
		}

		for (const entry of filtered) {
			const row = this.logListEl.createDiv({ cls: 'log-row' });
			row.style.cssText = 'display:flex;gap:8px;align-items:baseline;padding:3px 0;border-bottom:1px solid var(--background-modifier-border-hover);';

			// Timestamp
			const ts = row.createSpan();
			ts.style.cssText = 'color:var(--text-muted);white-space:nowrap;flex-shrink:0;';
			ts.textContent = new Date(entry.timestamp).toLocaleString();

			// Direction badge
			if (entry.direction) {
				const badge = row.createSpan({ text: entry.direction });
				const isToObsidian = entry.direction === 'todoist→obsidian';
				badge.style.cssText = `white-space:nowrap;flex-shrink:0;padding:1px 6px;border-radius:10px;font-size:10px;font-weight:600;background:${isToObsidian ? 'var(--color-green)' : 'var(--color-blue)'};color:#fff;opacity:0.85;`;
			}

			// Action
			const action = row.createSpan({ text: entry.action });
			action.style.cssText = 'font-weight:600;color:var(--text-accent);white-space:nowrap;flex-shrink:0;';

			// Details
			const details = row.createSpan({ text: entry.details });
			details.style.cssText = 'color:var(--text-normal);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;';
			details.title = entry.details; // full text on hover

			// Task ID
			if (entry.taskId) {
				const tid = row.createSpan({ text: entry.taskId });
				tid.style.cssText = 'color:var(--text-muted);font-size:11px;white-space:nowrap;flex-shrink:0;';
			}
		}
	}

	onClose() {
		const { contentEl } = this;
		contentEl.empty();
	}
}

export class ExcludedFoldersModal extends Modal {
	private plugin: UltimateTodoistSync;
	private excluded: Set<string>;
	private onSave: (folders: string[]) => void;

	constructor(app: App, plugin: UltimateTodoistSync, onSave: (folders: string[]) => void) {
		super(app);
		this.plugin = plugin;
		this.excluded = new Set(plugin.settings.excludedFolders);
		this.onSave = onSave;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.addClass('uts-excluded-folders-modal');

		contentEl.createEl('h3', { text: 'Exclude Folders from Todoist Sync' });
		contentEl.createEl('p', {
			text: 'Checked folders will be ignored — tasks inside them will not be synced with Todoist. Excluding a parent folder automatically excludes all its subfolders.',
			cls: 'uts-excluded-folders-desc'
		});

		// Build folder list
		const allFolders: TFolder[] = [];
		const storagePath = this.plugin.settings.storageDirectory;
		this.app.vault.getAllLoadedFiles().forEach(f => {
			if (f instanceof TFolder && f.path !== '/') {
				if (f.path.startsWith('.')) return;
				if (f.path === storagePath || f.path.startsWith(storagePath + '/')) return;
				allFolders.push(f);
			}
		});
		allFolders.sort((a, b) => a.path.localeCompare(b.path));

		const treeContainer = contentEl.createDiv({ cls: 'uts-excluded-folders-tree' });

		const isParentExcluded = (folderPath: string): boolean => {
			for (const ex of this.excluded) {
				if (folderPath.startsWith(ex + '/')) return true;
			}
			return false;
		};

		const renderRows = () => {
			treeContainer.empty();
			for (const folder of allFolders) {
				const depth = folder.path.split('/').length - 1;
				const parentDisabled = isParentExcluded(folder.path);
				const isExcluded = this.excluded.has(folder.path);

				const row = treeContainer.createDiv({ cls: 'uts-excluded-folder-row' });
				row.style.paddingLeft = `${depth * 20 + 12}px`;

				const checkbox = row.createEl('input', { type: 'checkbox' });
				checkbox.checked = isExcluded || parentDisabled;
				checkbox.disabled = parentDisabled;
				if (parentDisabled) {
					row.style.opacity = '0.5';
				}

				const label = row.createEl('span', { text: folder.name, cls: 'uts-excluded-folder-label' });

				label.addEventListener('click', () => {
					if (parentDisabled) return;
					checkbox.checked = !checkbox.checked;
					checkbox.dispatchEvent(new Event('change'));
				});

				checkbox.addEventListener('change', () => {
					if (checkbox.checked) {
						this.excluded.add(folder.path);
					} else {
						this.excluded.delete(folder.path);
					}
					renderRows();
				});
			}
		};
		renderRows();

		// Save / Cancel buttons
		const btnRow = contentEl.createDiv({ cls: 'uts-excluded-folders-actions' });
		const saveBtn = btnRow.createEl('button', { text: 'Save', cls: 'mod-cta' });
		saveBtn.addEventListener('click', () => {
			this.onSave(Array.from(this.excluded));
			this.close();
		});
		const cancelBtn = btnRow.createEl('button', { text: 'Cancel' });
		cancelBtn.addEventListener('click', () => this.close());
	}

	onClose() {
		this.contentEl.empty();
	}
}
