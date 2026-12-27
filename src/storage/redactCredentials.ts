/**
 * Backups live in an ordinary vault folder, which gets synced, shared and committed
 * to Git, so they must not carry anything that grants access to the account.
 *
 * Kept free of imports so it can be unit-tested directly.
 */

/**
 * The plugin's own setting (and its older spelling), plus the copies Todoist sends
 * back: a full sync includes the caller's token as `user.token`, and a websocket
 * address that authenticates by itself.
 */
const CREDENTIAL_KEYS = new Set(['todoistapitoken', 'token', 'websocket_url']);

/** The same JSON without credentials, or undefined when it does not parse. */
export function redactCredentials(json: string): string | undefined {
    try {
        return JSON.stringify(
            JSON.parse(json),
            (key, value) => (CREDENTIAL_KEYS.has(key.toLowerCase()) ? undefined : value),
            2
        );
    } catch {
        return undefined;
    }
}

export function containsCredentials(json: string): boolean {
    return /"(todoistapitoken|token|websocket_url)"\s*:\s*"[^"]/i.test(json);
}
