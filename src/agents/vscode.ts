/**
 * Handing a task to an agent in VS Code: what to ask, and the link that opens it as
 * a draft in the Agents window.
 *
 * Free of `obsidian` imports so it can be unit-tested directly.
 */
import { getTaskId, parseTaskLine } from '../data/taskLine';

const indentation = (line: string) => line.length - line.trimStart().length;

/**
 * The task at a line, or the one that line is a detail of, with everything
 * indented below it.
 */
export function agentPrompt(lines: string[], index: number): string | undefined {
	const at = findTask(lines, index);
	if (at === undefined) return undefined;
	const { title, fields } = parseTaskLine(lines[at])!;
	const id = getTaskId(lines[at]);
	const references = [
		...(fields.labels.length > 0 ? [`Tags: ${fields.labels.map((label) => `#${label}`).join(' ')}`] : []),
		// Not the app link: the agent may well run on a machine without the app.
		...(id ? [`Todoist: https://app.todoist.com/app/task/${id}`] : []),
	];
	return [title, details(lines, at).join('\n'), references.join('\n')].filter(Boolean).join('\n\n');
}

function findTask(lines: string[], index: number): number | undefined {
	let indent = Infinity;
	for (let i = index; i >= 0; i--) {
		if (!lines[i].trim()) {
			if (i === index) return undefined;
			continue;
		}
		if (indentation(lines[i]) >= indent) continue;
		if (parseTaskLine(lines[i])?.title) return i;
		indent = indentation(lines[i]);
		if (indent === 0) return undefined;
	}
	return undefined;
}

/** What is indented below a task, moved to the left, without our own metadata. */
function details(lines: string[], at: number): string[] {
	const found: string[] = [];
	for (const line of lines.slice(at + 1)) {
		if (line.trim() && indentation(line) <= indentation(lines[at])) break;
		found.push(line);
	}
	while (found.length > 0 && !found[found.length - 1].trim()) found.pop();
	const margin = Math.min(...found.filter((line) => line.trim()).map(indentation));
	return found.map((line) => {
		const task = parseTaskLine(line);
		const text = task ? `${line.slice(0, indentation(line))}- [${task.fields.checked ? 'x' : ' '}] ${task.title}` : line;
		return text.slice(margin);
	});
}

/**
 * The folder agents work in, as VS Code addresses it.
 * @param folder `host:/path` on an SSH host, `/path` on this computer, or a URI
 */
export function workspaceUri(folder: string): string | undefined {
	if (/^[\w-]+:\/\/./.test(folder)) return folder;
	const [, host, path] = /^(?:([^\s/:]+):)?(\/.*)$/.exec(folder) ?? [];
	if (!path) return undefined;
	const encodedPath = path.split('/').map(encodeURIComponent).join('/');
	return host ? `vscode-remote://ssh-remote+${host}${encodedPath}` : `file://${encodedPath}`;
}

/** Opens the Agents window with a draft. Sending it is up to the user. */
export function agentLink(prompt: string, workspace: string): string {
	// VS Code decodes the query twice. Encoded once, the `+` of `ssh-remote+host` would
	// arrive as a space, and an `&` would cut the prompt short.
	const encode = (text: string) => encodeURIComponent(encodeURIComponent(text));
	return `vscode://agents/new?prompt=${encode(prompt)}&workspace=${encode(workspace)}`;
}
