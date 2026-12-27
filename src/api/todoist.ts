import { requestUrl } from 'obsidian';

const API = 'https://api.todoist.com/api/v1';

export interface TodoistTask {
	id: string;
	content: string;
	description: string;
	project_id: string;
	labels: string[];
	priority: number;
	due: { date: string; is_recurring?: boolean } | null;
	checked: boolean;
	is_deleted?: boolean;
}

export interface TodoistComment {
	id: string;
	item_id: string;
	content: string;
	posted_at: string;
	is_deleted?: boolean;
}

export interface TodoistProject {
	id: string;
	name: string;
	is_deleted?: boolean;
}

/** Fields of a task as they are written, which is not quite how they are read. */
export interface TaskChanges {
	content?: string;
	description?: string;
	labels?: string[];
	priority?: number;
	due_date?: string;
	due_string?: string;
}

export type NewTask = TaskChanges & { content: string; project_id?: string; parent_id?: string };

export class TodoistError extends Error {
	/** @param status HTTP status, or undefined if Todoist could not be reached. */
	constructor(message: string, readonly status?: number) {
		super(message);
	}
	/** Whether it makes no sense to go on with other requests. */
	get isGeneral(): boolean {
		return this.status === undefined || this.status === 401 || this.status === 429;
	}
}

/** Todoist API v1, with a local copy of the open tasks that refresh() keeps current. */
export class TodoistClient {
	private tasks = new Map<string, TodoistTask>();
	private projectsById = new Map<string, TodoistProject>();
	private commentsById = new Map<string, TodoistComment>();
	private syncToken = '*';
	private pausedUntil = 0;

	constructor(private token: string) {}

	/** Fetch what changed since the last call, or everything the first time. */
	async refresh(): Promise<void> {
		const data = await this.sync(this.syncToken, ['items', 'projects', 'notes']);
		if (data.full_sync) {
			this.tasks.clear();
			this.projectsById.clear();
			this.commentsById.clear();
		}
		merge(this.tasks, data.items);
		merge(this.projectsById, data.projects);
		merge(this.commentsById, data.notes);
		this.syncToken = data.sync_token;
	}

	/** Everything in the account, for a backup. */
	exportAll(): Promise<unknown> {
		return this.sync('*', ['all']);
	}

	/**
	 * A task from the local copy. One that is absent was completed or deleted: a
	 * first refresh returns open tasks only. Use lookUp() to find out which.
	 */
	task(id: string): TodoistTask | undefined {
		return this.tasks.get(id);
	}

	get projects(): TodoistProject[] {
		return [...this.projectsById.values()];
	}

	comments(taskId: string): TodoistComment[] {
		return [...this.commentsById.values()]
			.filter((comment) => comment.item_id === taskId)
			.sort((a, b) => a.posted_at.localeCompare(b.posted_at));
	}

	/** Ask about a single task, whatever its state. Undefined if it is not there (any more). */
	async lookUp(id: string): Promise<TodoistTask | undefined> {
		try {
			const task = await this.request<TodoistTask>('GET', `tasks/${id}`);
			if (task.is_deleted) return undefined;
			this.tasks.set(id, task);
			return task;
		} catch (error) {
			// Deleted, in a project we have no access to, or not a valid id.
			if (error instanceof TodoistError && [404, 403, 400].includes(error.status!)) return undefined;
			throw error;
		}
	}

	async addTask(task: NewTask): Promise<TodoistTask> {
		const created = await this.request<TodoistTask>('POST', 'tasks', task);
		this.tasks.set(created.id, created);
		return created;
	}

	async updateTask(id: string, changes: TaskChanges): Promise<void> {
		this.tasks.set(id, await this.request<TodoistTask>('POST', `tasks/${id}`, changes));
	}

	/** A recurring task moves to its next date instead, which the next refresh shows. */
	async closeTask(id: string): Promise<void> {
		await this.request('POST', `tasks/${id}/close`);
		this.setChecked(id, true);
	}

	async reopenTask(id: string): Promise<void> {
		await this.request('POST', `tasks/${id}/reopen`);
		this.setChecked(id, false);
	}

	async deleteTask(id: string): Promise<void> {
		await this.request('DELETE', `tasks/${id}`);
		this.tasks.delete(id);
	}

	private setChecked(id: string, checked: boolean): void {
		const task = this.tasks.get(id);
		if (task) this.tasks.set(id, { ...task, checked });
	}

	private sync(syncToken: string, resourceTypes: string[]): Promise<any> {
		return this.request('POST', 'sync', { sync_token: syncToken, resource_types: resourceTypes });
	}

	private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
		if (Date.now() < this.pausedUntil) throw new TodoistError('Todoist asked us to slow down', 429);
		let response;
		try {
			response = await requestUrl({
				url: `${API}/${path}`,
				method,
				headers: { Authorization: `Bearer ${this.token}` },
				...(body === undefined ? {} : { contentType: 'application/json', body: JSON.stringify(body) }),
				throw: false,
			});
		} catch (error) {
			throw new TodoistError(`Todoist could not be reached (${(error as Error).message})`);
		}
		if (response.status === 429) {
			const seconds = Number(response.headers['retry-after'] ?? response.headers['Retry-After']) || 60;
			this.pausedUntil = Date.now() + seconds * 1000;
		}
		if (response.status >= 400) {
			throw new TodoistError(`Todoist refused ${method} ${path} (${response.status})`, response.status);
		}
		return response.text ? response.json : undefined;
	}
}

function merge<T extends { id: string; is_deleted?: boolean }>(into: Map<string, T>, changes: T[] = []): void {
	for (const change of changes) {
		if (change.is_deleted) into.delete(change.id);
		else into.set(change.id, change);
	}
}
