import { App, Notice } from 'obsidian';

import type { NewTask, TaskChanges, TodoistClient, TodoistComment, TodoistTask } from '../api/todoist';
import { TodoistError } from '../api/todoist';
import {
	changeTaskLine,
	fieldsFromTodoist,
	findParentId,
	labelToTag,
	linkTaskLine,
	parseTaskLine,
	type LineChanges,
	type TaskFields,
	type TaskLine,
} from '../data/taskLine';
import { toSafeLine } from '../data/untrustedText';
import type { PluginSettings, TaskLink } from '../settings/schema';
import type { Log } from '../storage/log';
import type { Note, Notes } from '../vault/notes';
import { type Field, mergeTask } from './merge';

/** A line can be away from the vault for a moment: cut, but not pasted yet. */
const MISSING_GRACE_MS = 60_000;

/**
 * Tasks completed while Obsidian was closed take a request each to tell from
 * deleted ones. Past this many, the rest wait for the next pass.
 */
const MAX_LOOKUPS = 40;

/** What a pass did, to be reported in one notice rather than one per task. */
type Outcome = 'created' | 'updated' | 'completed' | 'reopened' | 'pulled' | 'ticked off' | 'removed';

interface LineEdit {
	changes: LineChanges;
	comments: TodoistComment[];
	link: TaskLink;
}

export interface SyncHost {
	app: App;
	settings: PluginSettings;
	todoist: TodoistClient;
	notes: Notes;
	log: Log;
	isPrimaryDevice(): boolean;
	isExcluded(path: string): boolean;
	saveSettings(): Promise<boolean>;
}

/**
 * Keeps notes and Todoist in step. Everything happens in passes over the whole
 * vault, one at a time, started by the timer or shortly after an edit. A pass is
 * cheap when there is nothing to do: one request, and no notes opened.
 */
export class SyncEngine {
	/** How long the user has to stop typing before an edit is synced. */
	typingPauseMs = 2000;

	private running: Promise<void> | undefined;
	private runAgain = false;
	private stopped = false;
	private timer: number | undefined;
	private lastEditAt = 0;
	/** A pass was due while the user was typing. */
	private postponed = false;
	/** Notes edited this session, in which new tasks are therefore wanted. */
	private edited = new Set<string>();
	/** What there was to sync in each note at the last pass. */
	private synced = new Map<string, string>();
	/** An unfinished task that is waiting for the cursor to leave its line. */
	private waiting: { path: string; line: number } | undefined;
	private outcomes = new Map<Outcome, number>();
	private deletedInTodoist = 0;
	private lookups = 0;
	private lastError = '';

	constructor(private host: SyncHost) {}

	/** Sync now. Resolves when everything known at the time of the call is synced. */
	run(): Promise<void> {
		if (this.running) {
			this.runAgain = true;
			return this.running;
		}
		this.running = this.runPasses().finally(() => {
			this.running = undefined;
		});
		return this.running;
	}

	/** The user is typing in this note. */
	noteEdited(path: string): void {
		this.lastEditAt = Date.now();
		this.noteChanged(path);
	}

	/** This note has changed, by whatever means. */
	noteChanged(path: string): void {
		this.edited.add(path);
		this.schedule();
	}

	cursorMoved(): void {
		if (this.waiting && this.host.notes.cursorLine(this.waiting.path) !== this.waiting.line) this.schedule();
	}

	stop(): void {
		this.stopped = true;
		window.clearTimeout(this.timer);
	}

	private schedule(): void {
		if (this.stopped) return;
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.runIfNeeded(), this.typingPauseMs);
	}

	/** Most edits have nothing to do with a task, and should not cost a request. */
	private async runIfNeeded(): Promise<void> {
		if (this.postponed) return this.run();
		for (const path of this.edited) {
			const note = await this.host.notes.get(path);
			if ((note ? this.signature(note) : '') !== (this.synced.get(path) ?? '')) return this.run();
		}
	}

	private signature(note: Note): string {
		const newLines = note.newLines.filter(({ task }) => this.isWanted(task)).map(({ text }) => text);
		return newLines.length + note.ids.size === 0 ? '' : JSON.stringify([[...note.ids], [...note.tasks.values()], newLines]);
	}

	private isWanted(task: TaskLine): boolean {
		return task.tagged || this.host.settings.enableFullVaultSync;
	}

	private async runPasses(): Promise<void> {
		const { settings, log } = this.host;
		if (this.stopped || !settings.syncEnabled || !this.host.isPrimaryDevice()) return;
		this.postponed = Date.now() - this.lastEditAt < this.typingPauseMs;
		if (this.postponed) return this.schedule();

		this.outcomes.clear();
		this.deletedInTodoist = 0;
		this.lookups = 0;
		try {
			do {
				this.runAgain = false;
				// What was pushed may have had consequences: completing a recurring
				// task gives it a new date.
				if (await this.pass()) await this.pass();
			} while (this.runAgain);
			this.lastError = '';
		} catch (error) {
			this.reportFailure(error as Error);
		} finally {
			await this.host.saveSettings();
			this.reportOutcomes();
			await log.flush();
		}
	}

	/** @returns whether anything was sent to Todoist. */
	private async pass(): Promise<boolean> {
		const { todoist, notes, settings } = this.host;
		await todoist.refresh();
		const pushedBefore = this.pushCount();

		const vault = await notes.scan(settings.storageDirectory);
		this.synced = new Map(vault.map((note) => [note.path, this.signature(note)]));
		this.waiting = undefined;

		const places = this.findTasks(vault);
		for (const note of vault) {
			if (this.host.isExcluded(note.path)) continue;
			await this.syncNote(note, places);
			if (settings.obsidianToTodoistEnabled) await this.createTasks(note);
		}
		await this.handleMissing(vault);
		return this.pushCount() > pushedBefore;
	}

	private pushCount(): number {
		let count = 0;
		for (const outcome of ['created', 'updated', 'completed', 'reopened'] as const) count += this.outcomes.get(outcome) ?? 0;
		return count;
	}

	/** Which note each task is in. A copied line does not take the task with it. */
	private findTasks(vault: Note[]): Map<string, string> {
		const places = new Map<string, string>();
		for (const note of vault) {
			if (this.host.isExcluded(note.path)) continue;
			for (const id of note.tasks.keys()) {
				if (!places.has(id) || this.links[id]?.filePath === note.path) places.set(id, note.path);
			}
		}
		return places;
	}

	private get links(): Record<string, TaskLink> {
		return this.host.settings.taskFileMapping;
	}

	// ---------------------------------------------------------------- existing tasks

	private async syncNote(note: Note, places: Map<string, string>): Promise<void> {
		const edits = new Map<string, LineEdit>();
		for (const [id, task] of note.tasks) {
			if (places.get(id) !== note.path) continue;
			await this.forTask(id, note.path, async () => {
				const edit = await this.syncTask(id, note.path, task);
				if (edit) edits.set(id, edit);
			});
		}
		if (edits.size > 0) await this.editNote(note.path, edits);
	}

	/** Send this task's changes to Todoist. @returns those to make in the note. */
	private async syncTask(id: string, path: string, task: TaskLine): Promise<LineEdit | undefined> {
		const { todoist, settings } = this.host;
		const line = task.fields;
		// A line can have an id that is not known here, if data.json was lost or the
		// note came from elsewhere.
		const link = (this.links[id] ??= { filePath: path, note_count: todoist.comments(id).length });
		delete link.missingSince;

		const remote = await this.remoteTask(id, line, link);
		if (!remote) return undefined;
		const { fields, item } = remote;

		if (link.filePath !== path) {
			link.filePath = path;
			if (item && !fields.checked && settings.obsidianToTodoistEnabled) {
				await todoist.updateTask(id, { description: this.noteUrl(path) });
			}
		}

		const seen = link.seen ?? {
			// A tick on a line that was never compared is news, unless it is known to be
			// finished; any other difference is not.
			line: { checked: link.done ? line.checked : false },
			todoist: { checked: link.done ?? false },
		};
		const winner = settings.todoistToObsidianEnabled ? settings.conflictResolutionStrategy : 'obsidian-wins';
		const { push, pull } = mergeTask(line, fields, seen, winner);

		// From here on the difference is known on both sides, except where the user has
		// paused the push: those edits are still to be sent.
		const nowSeen = { line: { ...line } as Partial<TaskFields>, todoist: { ...fields } as Partial<TaskFields> };
		const keepPending = (field: Field) => {
			Object.assign(nowSeen.line, { [field]: seen.line[field] });
			Object.assign(nowSeen.todoist, { [field]: seen.todoist[field] });
		};
		if (settings.obsidianToTodoistEnabled) {
			const sent = push.filter((field) => field === 'checked' || settings.obsidianToTodoistScope === 'full');
			await this.push(id, path, task, sent, item);
			for (const field of sent) Object.assign(nowSeen.todoist, { [field]: line[field] });
		} else {
			push.forEach(keepPending);
		}

		const isDone = nowSeen.todoist.checked ?? false;
		// A deleted task: its line is still open, and nothing more is known of it.
		if (!(link.done && isDone && !line.checked && !link.seen && push.length === 0)) {
			link.seen = isDone
				? { line: { checked: nowSeen.line.checked }, todoist: { checked: true } }
				: nowSeen;
		}
		if (isDone) link.done = true;
		else delete link.done;

		if (!settings.todoistToObsidianEnabled) return undefined;
		const wholeLine = settings.todoistToObsidianScope === 'full';
		const pulled = pull.filter((field) => wholeLine || field === 'checked' || field === 'due');
		const comments = wholeLine ? todoist.comments(id).slice(link.note_count ?? 0) : [];
		if (pulled.length + comments.length === 0) return undefined;
		const changes: LineChanges = Object.assign({}, ...pulled.map((field) => ({ [field]: fields[field] })));
		if (changes.content !== undefined && item) changes.content = item.content;
		return { changes, comments, link };
	}

	/**
	 * The task as it is in Todoist. A finished one is usually not in the local copy,
	 * so it is the line that supplies everything but its being finished.
	 */
	private async remoteTask(
		id: string,
		line: TaskFields,
		link: TaskLink
	): Promise<{ fields: TaskFields; item?: TodoistTask } | undefined> {
		const { todoist } = this.host;
		let item = todoist.task(id);
		// Whether a task was completed or deleted makes no difference once the line is
		// ticked, and asking takes a request.
		if (!item && (line.checked || link.done)) return { fields: { ...line, checked: true } };
		if (!item) {
			if (this.lookups >= MAX_LOOKUPS) return undefined;
			this.lookups++;
			item = await todoist.lookUp(id);
		}
		if (!item) {
			this.markDeleted(id, link);
			return undefined;
		}
		return { fields: fieldsFromTodoist(item), item };
	}

	private markDeleted(id: string, link: TaskLink): void {
		link.done = true;
		delete link.seen;
		this.deletedInTodoist++;
		this.host.log.add('DELETED_IN_TODOIST', 'Line left as it is and no longer synced', link.filePath, id, 'todoist→obsidian');
	}

	private async push(id: string, path: string, task: TaskLine, fields: Field[], item?: TodoistTask): Promise<void> {
		if (fields.length === 0) return;
		const { todoist } = this.host;
		if (fields.includes('checked') && !task.fields.checked) {
			await todoist.reopenTask(id);
			this.record('reopened', task.title, path, id);
		}
		const rest = fields.filter((field) => field !== 'checked');
		if (rest.length > 0) {
			await todoist.updateTask(id, toTodoist(task, rest, item));
			this.record('updated', `${task.title} (${rest.join(', ')})`, path, id);
		}
		if (fields.includes('checked') && task.fields.checked) {
			await todoist.closeTask(id);
			this.record('completed', task.title, path, id);
		}
	}

	private async editNote(path: string, edits: Map<string, LineEdit>): Promise<void> {
		const editors = new Map(
			[...edits].map(([id, { changes, comments }]) => [id, (line: string) => {
				const indent = `${/^\s*/.exec(line)![0]}\t`;
				const added = comments.map((comment) => `\n${indent}- ${localTime(comment.posted_at)} ${toSafeLine(comment.content)}`);
				return changeTaskLine(line, changes) + added.join('');
			}])
		);
		// Until the note is written these changes are still to be made.
		const edited = await this.host.notes.editTasks(path, editors).catch((error) => {
			console.warn('[Todoist Sync]', error);
			return new Map<string, string>();
		});
		for (const [id, { changes, comments, link }] of edits) {
			const newLine = edited.get(id)?.split('\n')[0];
			const now = newLine === undefined ? undefined : parseTaskLine(newLine)?.fields;
			for (const field of Object.keys(changes) as Field[]) {
				if (now) Object.assign(link.seen!.line, { [field]: now[field] });
				else delete link.seen!.todoist[field];
			}
			if (!now) continue;
			link.note_count = (link.note_count ?? 0) + comments.length;
			this.record(changes.checked ? 'ticked off' : 'pulled', Object.keys(changes).join(', ') || 'comments', path, id);
		}
	}

	// --------------------------------------------------------------------- new tasks

	private async createTasks(note: Note): Promise<void> {
		const { settings, notes } = this.host;
		// Old notes may well contain #todoist lines that were never meant to be sent.
		if (!settings.enableFullVaultSync && note.ids.size === 0 && !this.edited.has(note.path)) return;
		for (const { index, text, task } of note.newLines) {
			if (!this.isWanted(task)) continue;
			// Without the tag there is no telling whether the user has finished writing.
			if (!task.tagged && notes.cursorLine(note.path) === index) {
				this.waiting = { path: note.path, line: index };
				this.synced.delete(note.path);
				continue;
			}
			await this.forTask(undefined, note.path, () => this.createTask(note.path, index, text, task));
		}
	}

	private async createTask(path: string, index: number, text: string, task: TaskLine): Promise<void> {
		const { todoist, notes, settings } = this.host;
		const lines = (await notes.read(path)).split('\n');
		const parentId = lines[index] === text ? findParentId(lines, index) : undefined;
		const parent = parentId ? todoist.task(parentId) : undefined;
		const project = todoist.projects.find(({ name }) => task.fields.labels.includes(name));
		const projectId = project?.id ?? settings.fileMetadata[path]?.defaultProjectId ?? settings.defaultProjectId;

		const created = await todoist.addTask({
			...toTodoist(task, ['content', 'priority', 'labels', ...(task.fields.due ? ['due' as const] : [])]),
			content: task.title,
			description: this.noteUrl(path),
			// A subtask is always in its parent's project.
			...(parent && !parent.checked ? { parent_id: parent.id } : projectId ? { project_id: projectId } : {}),
		} as NewTask);

		const written = await notes
			.replaceLine(path, index, text, linkTaskLine(text, created.id, settings.useAppURI))
			.catch(() => false);
		if (!written) {
			// The user kept typing. Take it back, and try again once they stop.
			await todoist.deleteTask(created.id);
			this.schedule();
			return;
		}
		// Not ticked yet as far as Todoist knows, so a ticked line is completed next.
		this.links[created.id] = {
			filePath: path,
			seen: { line: { ...task.fields, checked: false }, todoist: fieldsFromTodoist(created) },
		};
		this.record('created', task.title, path, created.id);
	}

	// ----------------------------------------------------------------- removed lines

	private async handleMissing(vault: Note[]): Promise<void> {
		const { todoist, notes, settings } = this.host;
		const present = new Set(vault.flatMap((note) => [...note.ids]));
		for (const [id, link] of Object.entries(this.links)) {
			// Just created, after the vault was read.
			if (present.has(id) || (await notes.get(link.filePath))?.ids.has(id)) continue;
			if (link.done) {
				delete this.links[id];
				continue;
			}
			link.missingSince ??= Date.now();
			if (Date.now() - link.missingSince < MISSING_GRACE_MS) continue;
			// Only a line that was removed is a decision about the task. With the whole
			// note gone, it may just not have arrived on this device.
			const isRemoved = notes.exists(link.filePath) && !this.host.isExcluded(link.filePath) && settings.obsidianToTodoistEnabled
				&& settings.obsidianToTodoistScope === 'full';
			await this.forTask(id, link.filePath, async () => {
				if (isRemoved && todoist.task(id)?.checked === false) {
					await todoist.deleteTask(id);
					this.record('removed', 'Line removed from the note', link.filePath, id);
				}
				delete this.links[id];
			});
		}
	}

	// --------------------------------------------------------------------- reporting

	/** Run something for one task, without letting its failure stop the others. */
	private async forTask(id: string | undefined, path: string, action: () => Promise<void>): Promise<void> {
		try {
			await action();
		} catch (error) {
			if (!(error instanceof TodoistError) || error.isGeneral) throw error;
			const link = id ? this.links[id] : undefined;
			if (link && error.status === 404) return this.markDeleted(id!, link);
			console.error('[Todoist Sync]', error);
			this.host.log.add('FAILED', error.message, path, id);
		}
	}

	private record(outcome: Outcome, details: string, path: string, id: string): void {
		this.outcomes.set(outcome, (this.outcomes.get(outcome) ?? 0) + 1);
		const fromTodoist = outcome === 'pulled' || outcome === 'ticked off';
		this.host.log.add(outcome.toUpperCase().replace(' ', '_'), details, path, id, fromTodoist ? 'todoist→obsidian' : 'obsidian→todoist');
	}

	private reportOutcomes(): void {
		if (this.outcomes.size > 0) {
			new Notice(`Todoist: ${[...this.outcomes].map(([outcome, count]) => `${count} ${outcome}`).join(', ')}`);
		}
		if (this.deletedInTodoist > 0) {
			new Notice(`${this.deletedInTodoist} task(s) no longer exist in Todoist. Their lines are left as they are and no longer synced.`);
		}
	}

	private reportFailure(error: Error): void {
		console.error('[Todoist Sync]', error);
		this.host.log.add('SYNC_FAILED', error.message);
		// Once per problem: being offline for an afternoon is one of them.
		const status = error instanceof TodoistError ? error.status : undefined;
		const message = status === 401 || status === 403
			? 'Todoist rejected the API token. Please check it in the settings.'
			: `Todoist sync failed: ${error.message}`;
		const isOffline = error instanceof TodoistError && status === undefined;
		if (!isOffline && message !== this.lastError) new Notice(message);
		this.lastError = message;
	}

	private noteUrl(path: string): string {
		return `[${path}](${encodeURI(`obsidian://open?vault=${this.host.app.vault.getName()}&file=${path}`)})`;
	}
}

/** The given fields of a line, as the Todoist API takes them. */
function toTodoist(task: TaskLine, fields: Field[], item?: TodoistTask): TaskChanges {
	const { due, priority, labels } = task.fields;
	const changes: TaskChanges = {};
	if (fields.includes('content')) changes.content = task.title;
	if (fields.includes('priority')) changes.priority = priority;
	if (fields.includes('due')) Object.assign(changes, due ? { due_date: due } : { due_string: 'no date' });
	if (fields.includes('labels')) {
		// Todoist's own spelling of a label may not be possible in a tag.
		const original = (tag: string) => item?.labels.find((label) => labelToTag(label) === tag) ?? tag;
		const marker = item && !item.labels.includes('todoist') ? [] : ['todoist'];
		changes.labels = [...labels.map(original), ...marker];
	}
	return changes;
}

function localTime(date: string): string {
	return new Date(date).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
}
