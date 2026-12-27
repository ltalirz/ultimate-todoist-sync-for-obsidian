# Ultimate Todoist Sync for Obsidian

The Ultimate Todoist Sync plugin automatically creates tasks in Todoist and synchronizes task state between Obsidian and Todoist.


## Demo

![Typing a task in Obsidian and seeing it in Todoist](/attachment/demo.gif)


## Features

| Feature                  | Obsidian → Todoist | Todoist → Obsidian |
|--------------------------|--------------------|--------------------|
| Add task                 | ✅                | 🔜                |
| Delete task              | ✅                | line is kept, sync stops |
| Modify task content      | ✅                | ✅ (optional)     |
| Modify task due date     | ✅                | ✅                |
| Modify task labels/tags  | ✅                | ✅ (optional)     |
| Mark task as completed   | ✅                | ✅                |
| Mark task as uncompleted | ✅                | ✅                |
| Modify priority          | ✅                | ✅ (optional)     |
| Task notes/comments      | 🔜                | ✅ (optional)     |
| Move tasks between files | ✅                | –                 |


## Installation

This is a maintained fork of [HeroBlackInk/ultimate-todoist-sync-for-obsidian](https://github.com/HeroBlackInk/ultimate-todoist-sync-for-obsidian). The version in Obsidian's community plugins comes from there, and does not have the changes made here since 2.0.3.

1. Download `ultimate-todoist-sync.zip` from the [latest release](https://github.com/ltalirz/ultimate-todoist-sync-for-obsidian/releases/latest).
2. Unzip it into `<vault>/.obsidian/plugins/`. When updating, replace the plugin's files but keep your `data.json`.
3. Reload Obsidian, and enable `Ultimate Todoist Sync` under `Settings` → `Community plugins`.

Don't click `Update` for this plugin within Obsidian: that would install the original again if it ever gets a newer version.


## Configuration

1. Open Obsidian's `Settings` window
2. Select the `Community plugins` tab on the left
3. Under `Installed plugins`, click the gear icon next to the `Ultimate Todoist Sync` plugin
4. Enter your Todoist API token (in Todoist: Settings → Integrations → Developer) and click `Connect`


## Settings

1. **Sync interval**
   How often to sync, in seconds: 300 by default, and at least 20.

2. **Default project**
   New tasks will be added to the default project, and you can change the default project in the settings or use a project tag to specify a particular project.

3. **Obsidian → Todoist** (default: on)
   - *Everything* (default): edits to text, due date, priority and labels are sent,
     and removing a line deletes its task, unless the line turns up again within a minute.
   - *New tasks and completion only*: Todoist owns the rest. Removing a line
     unlinks the task rather than deleting it.

4. **Todoist → Obsidian** (default: on)
   - *Completion and due date only* (default): nothing else on the line is touched.
   - *Everything*: also text, priority, labels, and comments as sub-items.

5. **If both sides changed**
   *Todoist wins* (default) or *Obsidian wins*. Only what you actually edited is
   ever sent, so a line that merely looks different from its task is not pushed
   over it.

6. **Full vault sync**
   Off by default. Sends every task in your vault to Todoist, and adds `#todoist` to its line.

7. **Excluded folders**
   Notes in these folders are not synced. Template folders, hidden folders, and plugin storage are excluded automatically.

8. **Agent folder**
   Where [VS Code agents](#hand-a-task-to-an-agent-in-vs-code) start on a task.

9. **Primary device**
   If you open the vault on several devices, only this one syncs with Todoist.

10. **Backups**
   Settings and changed notes are backed up to the storage folder in your vault. The API token is left out.


## How it syncs

The plugin remembers what each task looked like on both sides at the last sync, and
compares. It syncs on a timer, and about two seconds after you stop typing.

- A task that is completed in Todoist is ticked in the note.
- A task that is deleted in Todoist leaves its line as it is, and is no longer synced.
- A line that you move to another note, or that comes back after being cut, keeps its task.


## Usage

### Task format

| Syntax | Description | Example |
| --- | --- | --- |
|#todoist|Tasks marked with `#todoist` will be added to Todoist, while tasks without the `#todoist` tag will not be processed. Tasks that were already there are picked up once you edit their note. If you have enabled Full vault sync in the settings, `#todoist` will be added automatically.| `- [ ] task #todoist`|
| 📅YYYY-MM-DD | The date format is 📅YYYY-MM-DD, indicating the due date of a task. | `- [ ] task content 📅2025-02-05 #todoist`   <br>Supports the following calendar emojis: 📅📆🗓🗓️|
| #projectTag | New tasks will be added to the default project (e.g. inbox). You can change the default project in the settings or use a tag with the same name to specify a particular project. | `- [ ] taskA #todoist` will be added to inbox.<br>`- [ ] taskB #tag #testProject #todoist` will be added to testProject.|
| #tag | Note that all tags without a project of the same name are treated as normal tags. | `- [ ] task #tagA #tagB #tagC #todoist` |
| `!!<number>` | The priority of the task (a number between 1 and 4, 4 for very urgent and 1 for natural).<br>**Note**: Keep in mind that very urgent is the priority 1 on clients. So, the priority 1 in the client corresponds to the number 4 here (because that's how the official API of Todoist is designed). | `- [ ] task !!4 #todoist` |

### Set a default project for each file separately

The default project in the setting applies to all files. You can set a separate default project for each file using command.

<img src="/attachment/command-set-default-project-for-file.png" width="500">
<img src="/attachment/default-project-for-file-modal.png" width="500">

You can see the current file's default project in the status bar at the bottom right corner.
<img src="/attachment/statusBar.png" width="500">

### Hand a task to an agent in VS Code

Put the cursor on a task and run `Open task in VS Code agents`. This opens VS Code's
[Agents window](https://code.visualstudio.com/docs/agents/run/agents-window) with a draft made of the task, everything
indented below it, its tags, and a link to it in Todoist. Nothing runs until you send
it. The task does not need to be in Todoist. If VS Code already has an unsent draft, it keeps that one instead.

```markdown
- [ ] Fix flaky login test #my-repo #todoist
    - Goal: no more `sleep` in the login tests
    - Done when: they pass 20 times in a row
```

Set the `Agent folder` in the settings first:

| Where | Example |
| --- | --- |
| SSH host, as in your `~/.ssh/config` | `devbox:/home/me/repos` |
| This computer | `/Users/me/repos` |
| Any other VS Code folder URI | `vscode-remote://tunnel+box/home/me/repos` |

This can be the parent folder of several repositories, so that the agent finds out itself which
ones a task concerns. Help it with an `AGENTS.md` in that folder:

```markdown
# Repositories
- my-api: Python backend, database migrations
- my-web: React frontend

# For every task
1. Work out which repositories it concerns, and say which and why. Ask if it is unclear.
2. Read their own AGENTS.md or README.
3. Create a git worktree and branch in each one you change. Leave the main checkout alone.
4. Open one pull request per repository, with the Todoist link.
```

Check the draft before sending it if others can edit the task or comment on it: the agent
takes all of it as instructions.


## Development

### Prerequisites

- [Node.js](https://nodejs.org/) (v18+ — `npm test` uses the built-in test runner)
- npm
- An Obsidian vault for testing

### Quick Start

The recommended way is to clone the repo directly into your vault's plugin directory, so that builds are immediately available to Obsidian:

```bash
cd /path/to/your-vault/.obsidian/plugins/
git clone https://github.com/ltalirz/ultimate-todoist-sync-for-obsidian.git
cd ultimate-todoist-sync-for-obsidian
npm install
```

### Build

```bash
# Development (watch mode, auto-rebuilds on file change)
npm run dev

# Production (type-check + bundle)
npm run build
```

After each rebuild, reload Obsidian (`Ctrl/Cmd+P` → "Reload app without saving") or disable and re-enable the plugin in settings.

### Tests

```bash
# Run all tests
npm test

# Run a single test file
node --test tests/unit/editorContentDiff.test.mjs
```

`npm test` runs Node's built-in test runner over `tests/unit/`
and `tests/integration/`. A `pretest` step
bundles the modules under test to `tests/.build/` first (they are TypeScript, and
the tests import the compiled output), so run `npm test` rather than `node --test`
on its own after changing source — or the tests will run against a stale bundle.

The unit tests cover the logic that needs no Obsidian: reading and changing task lines
(`src/data/`), deciding which side wins (`src/sync/merge.ts`), writing into an open
editor, reading older settings, and keeping the API token out of backups.

The integration tests run the whole bundled plugin against an in-memory vault, a
simulated editor and a fake Todoist (`tests/integration/support/`), so no account,
network or Obsidian install is needed:

| File | What is covered |
| --- | --- |
| `startup.test.mjs` | Loading, upgrading, and what an idle sync costs |
| `sync.test.mjs` | Changes on either side or both, moved and removed lines, failures |
| `editing.test.mjs` | Typing, moving the cursor, checkboxes, cut and paste, with autosave |
| `security.test.mjs` | The API token, and untrusted text from Todoist |
| `settings.test.mjs` | The settings page and the dialogs |
| `agents.test.mjs` | Opening a task in VS Code |

When fixing a sync bug, reproduce it there first. The fakes only know what we
know about Obsidian, so look at a build in a real vault before releasing it (see
Manual Install below).

### Project Structure

```
main.ts              # Plugin entry point: startup, events, commands
src/
├── sync/engine.ts   # The sync: one pass over the vault at a time
├── sync/merge.ts    # Which way a difference is resolved
├── api/todoist.ts   # Todoist API v1 client
├── agents/          # Handing a task to VS Code
├── data/            # Reading and changing task lines
├── vault/           # Reading and writing notes, through the editor if open
├── settings/        # data.json and the settings tab
├── storage/         # Backups and log
└── ui/              # Modals
tests/               # Unit and integration tests (see Tests above)
```

### Manual Install

If you built the plugin elsewhere, copy these 3 files into `<vault>/.obsidian/plugins/ultimate-todoist-sync/`:

- `main.js`
- `manifest.json`
- `styles.css`


## Disclaimer

This plugin is for learning purposes only. The author makes no representations or warranties of any kind, express or implied, about the accuracy, completeness, or usefulness of this plugin and shall not be liable for any losses or damages resulting from the use of this plugin.

The author shall not be responsible for any loss or damage, including but not limited to data loss, system crashes, computer damage, or any other form of loss arising from software problems or errors. Users assume all risks and are solely responsible for any consequences resulting from the use of this product.

By using this plugin, you agree to be bound by all the terms of this disclaimer. If you have any questions, please contact the author.


## Contributing

Contributions are welcome! If you'd like to contribute to the plugin, please feel free to submit a pull request.


## License

This plugin is released under the [GNU GPLv3 License](/LICENSE.md).
