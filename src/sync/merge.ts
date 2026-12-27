/**
 * Deciding which way a difference between a note and Todoist should be resolved.
 *
 * The two sides alone cannot answer that: it takes what each looked like last time
 * to know which one changed. Without it, a task edited in Todoist looks just like
 * a line edited in Obsidian, and gets overwritten.
 *
 * Free of `obsidian` imports so it can be unit-tested directly.
 */
import type { TaskFields } from '../data/taskLine';

export type Field = keyof TaskFields;
export const FIELDS: Field[] = ['content', 'due', 'priority', 'labels', 'checked'];

/** Each side as of the last sync. A field is absent if it was never compared. */
export interface Seen {
	line: Partial<TaskFields>;
	todoist: Partial<TaskFields>;
}

export type ConflictWinner = 'todoist-wins' | 'obsidian-wins';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * `push` lists the fields to send to Todoist, `pull` those to write to the note.
 * Fields that differ but changed on neither side are in neither: that difference
 * was there before and has been left alone, for instance because of the sync scope.
 */
export function mergeTask(
	line: TaskFields,
	todoist: TaskFields,
	seen: Seen,
	winner: ConflictWinner
): { push: Field[]; pull: Field[] } {
	const push: Field[] = [];
	const pull: Field[] = [];
	for (const field of FIELDS) {
		if (same(line[field], todoist[field])) continue;
		// Never compared before: an old difference, not an edit, so nothing to push.
		const lineChanged = seen.line[field] !== undefined && !same(line[field], seen.line[field]);
		const todoistChanged = !same(todoist[field], seen.todoist[field]);
		if (lineChanged && (!todoistChanged || winner === 'obsidian-wins')) push.push(field);
		else if (todoistChanged) pull.push(field);
	}
	return { push, pull };
}
