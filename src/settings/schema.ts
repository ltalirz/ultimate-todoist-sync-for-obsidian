/**
 * What is stored in data.json, and how older versions of it are read.
 *
 * Free of `obsidian` imports so it can be unit-tested directly.
 */
import type { ConflictWinner, Seen } from '../sync/merge';

const SCHEMA_VERSION = 2;

/** A task that exists both in a note and in Todoist. */
export interface TaskLink {
	filePath: string;
	/** Completed or deleted in Todoist. Finished tasks cost nothing to keep. */
	done?: boolean;
	seen?: Seen;
	/** How many Todoist comments have been added to the note. */
	note_count?: number;
	/** When the line was first found to be gone from the vault. */
	missingSince?: number;
}

export interface PluginSettings {
	initialized: boolean;
	todoistAPIToken: string;
	defaultProjectName: string;
	defaultProjectId: string;
	automaticSynchronizationInterval: number;
	/** Per-note default projects. */
	fileMetadata: Record<string, { defaultProjectId?: string }>;
	taskFileMapping: Record<string, TaskLink>;
	enableFullVaultSync: boolean;
	useAppURI: boolean;
	syncEnabled: boolean;
	obsidianToTodoistEnabled: boolean;
	/** What an edit in the vault may change in Todoist, once the task exists. */
	obsidianToTodoistScope: 'create-and-complete' | 'full';
	todoistToObsidianEnabled: boolean;
	/** What a change in Todoist may change in the vault. */
	todoistToObsidianScope: 'status' | 'full';
	conflictResolutionStrategy: ConflictWinner;
	enableLog: boolean;
	storageDirectory: string;
	primaryDeviceId: string;
	excludedFolders: string[];
	/** Where VS Code agents work: `host:/path`, `/path` or a URI. */
	agentWorkspace: string;
	schemaVersion: number;
}

export function defaultSettings(): PluginSettings {
	return {
		initialized: false,
		todoistAPIToken: '',
		defaultProjectName: 'Inbox',
		defaultProjectId: '',
		automaticSynchronizationInterval: 300,
		fileMetadata: {},
		taskFileMapping: {},
		enableFullVaultSync: false,
		useAppURI: true,
		syncEnabled: true,
		obsidianToTodoistEnabled: true,
		obsidianToTodoistScope: 'full',
		todoistToObsidianEnabled: true,
		todoistToObsidianScope: 'status',
		conflictResolutionStrategy: 'todoist-wins',
		enableLog: true,
		storageDirectory: 'ultimate-todoist-sync',
		primaryDeviceId: '',
		excludedFolders: [],
		agentWorkspace: '',
		schemaVersion: SCHEMA_VERSION,
	};
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether this can be data.json at all, rather than something damaged. */
export function isUsable(data: unknown): data is Record<string, unknown> {
	return isObject(data) && 'todoistAPIToken' in data;
}

/** Complete, current settings from whatever a data.json or a backup contains. */
export function readSettings(data: Record<string, unknown>): PluginSettings {
	const settings = defaultSettings();
	for (const key of Object.keys(settings) as (keyof PluginSettings)[]) {
		if (data[key] !== undefined && data[key] !== null) Object.assign(settings, { [key]: data[key] });
	}
	if (!isObject(settings.fileMetadata)) settings.fileMetadata = {};
	const isOld = !(Number(data.schemaVersion) >= 2);
	settings.taskFileMapping = readLinks(data.taskFileMapping, isOld);
	settings.schemaVersion = SCHEMA_VERSION;

	if (isOld) {
		// 'manual' blocked a task until its conflict was resolved by hand.
		if (data.conflictResolutionStrategy !== 'obsidian-wins') settings.conflictResolutionStrategy = 'todoist-wins';
		// Off was the default, so its absence meant off.
		settings.todoistToObsidianEnabled = data.todoistToObsidianEnabled === true;
	}
	return settings;
}

function readLinks(data: unknown, isOld: boolean): Record<string, TaskLink> {
	const links: Record<string, TaskLink> = {};
	if (!isObject(data)) return links;
	for (const [id, entry] of Object.entries(data)) {
		if (!isObject(entry) || typeof entry.filePath !== 'string' || !entry.filePath) continue;
		links[id] = isOld
			// Whatever was conflicted or reported as an issue is simply synced again.
			? {
				filePath: entry.filePath,
				...(entry.status === 'nonActive' ? { done: true } : {}),
				...(typeof entry.note_count === 'number' ? { note_count: entry.note_count } : {}),
			}
			: (entry as unknown as TaskLink);
	}
	return links;
}
