/**
 * Reading a task from a line of a note, and changing it there.
 *
 *   - [ ] Buy milk 📅 2026-09-01 !!4 #errands [link](todoist://task?id=1) #todoist %%[todoist_id:: 1]%%
 *
 * Free of `obsidian` imports so it can be unit-tested directly.
 */
import { stripTaskContent, TAG } from './taskContent';
import { toSafeLine } from './untrustedText';

/** What is synced, in a form in which the two sides can be compared. */
export interface TaskFields {
	content: string;
	/** YYYY-MM-DD, or empty. */
	due: string;
	/** 1 (normal) to 4 (urgent). */
	priority: number;
	/** Sorted, and without `todoist`, which every synced line carries. */
	labels: string[];
	checked: boolean;
}

export interface TaskLine {
	id?: string;
	/** Carries #todoist. */
	tagged: boolean;
	/** The task text exactly as written, whereas fields.content is normalised. */
	title: string;
	fields: TaskFields;
}

/** Fields to write to a line. `content` is the text as Todoist has it. */
export type LineChanges = Partial<TaskFields>;

const CHECKBOX = /^(\s*- \[)([ xX])(\] )/;
const TODOIST_TAG = /#todoist(?![\p{L}\p{N}_/-])/iu;
const TODOIST_ID = /\[todoist_id::\s*(\w+)\]/;
const DUE = /(?:🗓️|📅|📆|🗓)\s?(\d{4}-\d{2}-\d{2})/u;
const PRIORITY = /\s!!([1-4])(?=\s|$)/;

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();
const normaliseLabels = (labels: string[]) =>
	[...new Set(labels.filter((label) => label && label.toLowerCase() !== 'todoist'))].sort();

/** A Todoist label as a tag, in which spaces and punctuation are not allowed. */
export const labelToTag = (label: string) => label.replace(/[^\p{L}\p{N}_/-]+/gu, '-');

export function parseTaskLine(line: string): TaskLine | undefined {
	const checkbox = CHECKBOX.exec(line);
	if (!checkbox) return undefined;
	const title = collapse(stripTaskContent(line));
	return {
		id: getTaskId(line),
		tagged: TODOIST_TAG.test(line),
		title,
		fields: {
			content: collapse(toSafeLine(title)),
			due: DUE.exec(line)?.[1] ?? '',
			priority: Number(PRIORITY.exec(line)?.[1] ?? 1),
			labels: normaliseLabels((line.match(TAG) ?? []).map((tag) => tag.slice(1))),
			checked: checkbox[2] !== ' ',
		},
	};
}

export function getTaskId(line: string): string | undefined {
	return TODOIST_ID.exec(line)?.[1];
}

/** A task as Todoist has it, in the form a line showing it would parse to. */
export function fieldsFromTodoist(item: {
	content: string;
	due?: { date?: string } | null;
	priority?: number;
	labels?: string[];
	checked?: boolean;
}): TaskFields {
	return {
		content: collapse(toSafeLine(stripTaskContent(toSafeLine(item.content)))),
		due: localDate(item.due?.date),
		priority: item.priority ?? 1,
		labels: normaliseLabels((item.labels ?? []).map(labelToTag)),
		checked: item.checked ?? false,
	};
}

/** Only a date with a time zone needs converting; others are local already. */
function localDate(date: string | undefined): string {
	if (!date?.endsWith('Z')) return date?.slice(0, 10) ?? '';
	const local = new Date(date);
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
}

/** The line with some fields changed, and everything else on it left alone. */
export function changeTaskLine(line: string, changes: LineChanges): string {
	let result = line;
	if (changes.checked !== undefined) {
		result = result.replace(CHECKBOX, `$1${changes.checked ? 'x' : ' '}$3`);
	}
	if (changes.content !== undefined) {
		const title = stripTaskContent(result);
		const replacement = toSafeLine(changes.content);
		// Functions, so that `$&` and the like in the text stay literal.
		if (title && replacement) result = result.replace(title, () => replacement);
	}
	if (changes.due !== undefined) {
		if (!changes.due) result = result.replace(new RegExp(`\\s*${DUE.source}`, 'u'), '');
		else if (DUE.test(result)) result = result.replace(DUE, `📅 ${changes.due}`);
		else result = insertBeforeTag(result, `📅 ${changes.due}`);
	}
	if (changes.priority !== undefined) {
		result = result.replace(PRIORITY, '');
		if (changes.priority > 1) result = insertBeforeTag(result, `!!${changes.priority}`);
	}
	if (changes.labels !== undefined) {
		const wanted = new Set(changes.labels);
		const present = new Set<string>();
		result = result.replace(new RegExp(`\\s?${TAG.source}`, 'gu'), (match) => {
			const label = match.trim().slice(1);
			present.add(label);
			return wanted.has(label) || label.toLowerCase() === 'todoist' ? match : '';
		});
		for (const label of changes.labels) {
			if (!present.has(label)) result = insertBeforeTag(result, `#${label}`);
		}
	}
	return result;
}

/** The line of a new task once Todoist has given it an id. */
export function linkTaskLine(line: string, id: string, useAppUri: boolean): string {
	const tagged = TODOIST_TAG.test(line) ? line.trimEnd() : `${line.trimEnd()} #todoist`;
	const url = useAppUri ? `todoist://task?id=${id}` : `https://app.todoist.com/app/task/${id}`;
	return `${insertBeforeTag(tagged, `[link](${url})`)} %%[todoist_id:: ${id}]%%`;
}

function insertBeforeTag(line: string, text: string): string {
	return line.replace(TODOIST_TAG, (tag) => `${text} ${tag}`);
}

/** The task a new line belongs under: the nearest line above that is indented less. */
export function findParentId(lines: string[], index: number): string | undefined {
	const indentation = (line: string) => line.length - line.trimStart().length;
	for (let i = index - 1; i >= 0 && lines[i].trim(); i--) {
		if (indentation(lines[i]) < indentation(lines[index])) return getTaskId(lines[i]);
	}
	return undefined;
}
