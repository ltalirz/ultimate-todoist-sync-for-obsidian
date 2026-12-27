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

### From within Obsidian

From Obsidian v1.3.5+, you can activate this plugin within Obsidian by doing the following:

1. Open Obsidian's `Settings` window
2. Select the `Community plugins` tab on the left
3. Make sure `Restricted mode` is **off**
4. Click `Browse` next to `Community Plugins`
5. Search for and click on `Ultimate Todoist Sync`
6. Click `Install`
7. Once installed, close the `Community Plugins` window
8. Under `Installed Plugins`, activate the `Ultimate Todoist Sync` plugin

You can update the plugin following the same procedure, clicking `Update` instead of `Install`

### Manually

If you would rather install the plugin manually, you can do the following:

1. Download the latest release of the plugin from the [Releases](https://github.com/HeroBlackInk/ultimate-todoist-sync-for-obsidian/releases) page.
2. Extract the downloaded zip file and copy the entire folder to your Obsidian plugins directory.
3. Enable the plugin in the Obsidian settings.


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

8. **Primary device**
   If you open the vault on several devices, only this one syncs with Todoist.

9. **Backups**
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


## Development

### Prerequisites

- [Node.js](https://nodejs.org/) (v18+ — `npm test` uses the built-in test runner)
- npm
- An Obsidian vault for testing

### Quick Start

The recommended way is to clone the repo directly into your vault's plugin directory, so that builds are immediately available to Obsidian:

```bash
cd /path/to/your-vault/.obsidian/plugins/
git clone https://github.com/HeroBlackInk/ultimate-todoist-sync-for-obsidian.git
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
