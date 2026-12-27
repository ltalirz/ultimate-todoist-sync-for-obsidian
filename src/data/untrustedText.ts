/**
 * Making text from Todoist safe to put on a line of a note.
 *
 * Anyone in a shared project can edit a task or comment on it, while notes are
 * executed by other plugins: a Dataview block or inline query, a Templater command.
 * Our own metadata is read back from the line as well, so text imitating it could
 * point the line at a different task.
 *
 * Kept free of imports so it can be unit-tested directly.
 */
export function toSafeLine(text: string): string {
    return text
        // Control characters and every kind of line break: must stay on one line.
        .replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, ' ')
        // Code, inline or fenced. All backticks go, since the prefix that makes
        // inline code executable is configurable.
        .replace(/`+/g, '')
        // Templater commands.
        .replace(/<%/g, '< %')
        // Comments and inline fields, which is what the todoist_id is written as.
        .replace(/%{2,}/g, '%')
        .replace(/([[(][^\][()]*?):{2,}/g, '$1:')
        .trim();
}

/** Whether a vault line already shows this Todoist text, as is or made safe. */
export function showsTodoistText(vaultText: string, todoistText: string): boolean {
    const shown = vaultText.trim();
    return shown === todoistText.trim() || shown === toSafeLine(todoistText);
}
