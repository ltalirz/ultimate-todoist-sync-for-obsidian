// An in-memory Todoist API v1: the endpoints the plugin calls, nothing more.
//
// It encodes behaviour observed against the real service that has caused bugs:
// - a full sync returns active tasks only; a completed task is simply absent
// - an incremental sync does report the completion, once, with checked=true
// - GET /tasks/:id still answers for a completed task
// - updated_at is a microsecond string on the sync endpoint

const PROJECT_ID = '6projectInbox0000';

export class FakeTodoist {
	items = new Map();
	comments = [];
	projects = [{ id: PROJECT_ID, name: 'Inbox', is_deleted: false }];
	requests = [];
	/** Artificial latency per request, in ms. */
	latency = 0;
	offline = false;
	/** Answer everything with this HTTP status instead. */
	status = undefined;
	/** The id of a task in a project the user has no access to. */
	forbidden = undefined;
	/** Reject a request on account of its body. */
	refuse = () => false;
	/** Called with each request before it is answered, to act in the meantime. */
	onRequest = async () => {};
	#rev = 0;
	#nextId = 1;
	#tokens = 0;

	addTask(fields = {}) {
		const id = fields.id ?? `6task${String(this.#nextId++).padStart(11, '0')}`;
		const item = {
			id,
			user_id: '1',
			project_id: PROJECT_ID,
			section_id: null,
			parent_id: null,
			added_by_uid: '1',
			assigned_by_uid: null,
			responsible_uid: null,
			labels: ['todoist'],
			deadline: null,
			duration: null,
			checked: false,
			is_deleted: false,
			added_at: '2026-01-01T00:00:00.000000Z',
			completed_at: null,
			due: null,
			priority: 1,
			child_order: 1,
			content: '',
			description: '',
			day_order: -1,
			is_collapsed: false,
			...fields,
		};
		this.items.set(id, item);
		this.#touch(item);
		return item;
	}
	/** Something the user does in the Todoist app. */
	edit(id, changes) {
		const item = this.items.get(id);
		Object.assign(item, changes);
		this.#touch(item);
	}
	complete(id) {
		// A recurring task is never done: closing it moves it to its next date.
		const { due } = this.items.get(id);
		if (due?.is_recurring) {
			const next = new Date(`${due.date}T00:00:00Z`);
			next.setUTCDate(next.getUTCDate() + 1);
			return this.edit(id, { due: { ...due, date: next.toISOString().slice(0, 10) } });
		}
		this.edit(id, { checked: true, completed_at: '2026-06-01T00:00:00.000000Z' });
	}
	comment(id, content) {
		const n = ++this.#rev;
		this.comments.push({ _rev: n, id: `c${n}`, item_id: id, content, posted_at: `2026-06-01T10:00:${String(n % 60).padStart(2, '0')}.000000Z` });
	}
	remove(id) {
		this.edit(id, { is_deleted: true });
	}
	get active() {
		return [...this.items.values()].filter((i) => !i.checked && !i.is_deleted);
	}
	resetRequests() {
		this.requests = [];
	}
	#touch(item) {
		item._rev = ++this.#rev;
		item.updated_at = `2026-01-01T00:00:00.${String(item._rev).padStart(6, '0')}Z`;
	}
	#public(item) {
		const { _rev, ...rest } = item;
		return structuredClone(rest);
	}

	#sync(body) {
		const params = typeof body === 'string' && body.startsWith('{')
			? JSON.parse(body)
			: Object.fromEntries(new URLSearchParams(body));
		const full = params.sync_token === '*';
		const since = Number(params.sync_token.split('.')[0]);
		const items = [...this.items.values()].filter((i) =>
			full ? !i.checked && !i.is_deleted : i._rev > since
		);
		return {
			full_sync: full,
			// Never the same token twice, even when nothing changed.
			sync_token: `${this.#rev}.${++this.#tokens}`,
			items: items.map((i) => this.#public(i)),
			projects: full ? this.projects : [],
			sections: [],
			labels: [],
			// The real service sends the caller's own token back, too.
			user: { id: '1', token: 'fake-token', websocket_url: 'wss://ws.test/?token=fake-token' },
			notes: this.comments.filter((c) => full || c._rev > since).map((c) => this.#public(c)),
		};
	}
	#applyFields(target, body) {
		for (const key of ['content', 'description', 'labels', 'priority', 'parent_id', 'project_id']) {
			if (body[key] !== undefined) target[key] = body[key];
		}
		if (body.due_date) {
			target.due = { date: body.due_date, string: body.due_date, lang: 'en', is_recurring: false, timezone: null };
		} else if (body.due_string === 'no date' || body.due_string === null) {
			target.due = null;
		}
	}

	handle = async (request) => {
		const { url, method = 'GET', body } = typeof request === 'string' ? { url: request } : request;
		const { pathname } = new URL(url);
		this.requests.push(`${method} ${pathname}`);
		if (this.latency) await new Promise((resolve) => setTimeout(resolve, this.latency));
		await this.onRequest(`${method} ${pathname}`);
		if (this.offline) throw new Error('net::ERR_INTERNET_DISCONNECTED');

		const respond = (status, json) => {
			if (status >= 400 && request.throw !== false) {
				throw Object.assign(new Error(`Request failed, status ${status}`), { status });
			}
			return { status, headers: {}, json, text: json === undefined ? '' : JSON.stringify(json) };
		};
		// The real service refuses ids from before the current API.
		if (/\/tasks\/\d+$/.test(pathname)) return respond(400, { error: 'V1_ID_CANNOT_BE_USED' });
		if (this.status) return respond(this.status, { error: 'as told' });
		if (this.refuse(body && JSON.parse(body))) return respond(400, { error: 'invalid' });
		const path = pathname.replace(/^\/api\/v1\//, '');

		if (path === 'sync') return respond(200, this.#sync(body));
		if (path === 'tasks' && method === 'POST') {
			const fields = {};
			this.#applyFields(fields, JSON.parse(body));
			return respond(200, this.#public(this.addTask(fields)));
		}
		const task = path.match(/^tasks\/([^/]+)(?:\/(close|reopen))?$/);
		if (task) {
			if (task[1] === this.forbidden) return respond(403, { error: 'Forbidden' });
			const item = this.items.get(task[1]);
			if (!item || item.is_deleted) return respond(404, { error: 'Task not found' });
			if (task[2] === 'close') return this.complete(item.id), respond(204);
			if (task[2] === 'reopen') return this.edit(item.id, { checked: false, completed_at: null }), respond(204);
			if (method === 'DELETE') return this.remove(item.id), respond(204);
			if (method === 'POST') {
				const changes = {};
				this.#applyFields(changes, JSON.parse(body));
				this.edit(item.id, changes);
			}
			return respond(200, this.#public(item));
		}
		throw new Error(`FakeTodoist: unhandled ${method} ${pathname}`);
	};
}
