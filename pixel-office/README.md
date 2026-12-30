# Pixel Office

English | [Русский](README_ru.md)

Watch Codex subagents work in a live illustrated office. Each subagent becomes
an employee with a desk, a moving speech bubble, a result window, delivery and
rest animations, and a visible failure state.

![Pixel Office showing several Codex subagents at work](docs/preview.png)

Local [Claude Code](#claude-code) sessions are supported too.

Pixel Office is a community project for the Codex desktop app. It is not an
official OpenAI product.

## What it does

Optional: [Google Docs and Sheets for the accounting employee](docs/GOOGLE_WORKSPACE.md) (individual file sharing, direct tasks only).

| Codex event | Office behavior |
| --- | --- |
| `spawn_agent` starts a subagent | A new employee enters and walks to an available desk |
| The subagent produces output | A cloud bubble follows the employee and shows the latest message |
| You click an employee | A window shows the result as formatted text, plus the task and complete output history |
| The subagent completes its task | The employee queues at the Boss with a paper until you open the result, then goes to rest |
| You click the board in the development room | The task board lists tasks, their employees, and unread results |
| An existing subagent receives more work | The employee is recalled to its desk |
| The task fails, pauses, or is interrupted | The employee discards the documents, returns to the desk, and enters a red failed state |
| More than six subagents are active | Additional employees wait near the entrance with briefcases |

The Boss displays a short speech bubble every 20-40 seconds while at least one
employee is working.

## Requirements

- macOS. The one-command installer uses `launchd`, and automatic Codex sidebar
  registration currently targets the macOS desktop app.
- Codex desktop app and Codex CLI with plugin support.
- Node.js 18 or newer.
- Python 3, used by `install.sh` to update the local Codex configuration.
- Port `8791` available for the live bridge. Demo mode can use another port.

## Installation

Clone or download this repository, then run:

```bash
cd pixel-office
./install.sh
```

The installer performs the following local changes:

1. Creates a `local-dev` marketplace in a sibling `local-marketplace`
   directory and points it at this source tree.
2. Registers that marketplace and enables `pixel-office@local-dev` in
   `~/.codex/config.toml`.
3. Runs `codex plugin add pixel-office@local-dev` to materialize the plugin in
   the Codex cache.
4. Installs the `ai.pixeloffice.bridge` LaunchAgent so the bridge starts at
   login and restarts after a crash.

Review [`install.sh`](install.sh) before running it if you do not want those
configuration changes. To install without the persistent LaunchAgent, use:

```bash
./install.sh --no-daemon
```

After installation, start a **new Codex thread** so the app loads the plugin's
skill and MCP server.

## Usage

No Pixel Office prompt is required. When a Codex conversation starts
subagents, the plugin asks Codex to ensure the bridge is running and open
`http://localhost:8791/` in the app's right sidebar. The bridge also registers
Pixel Office in the sidebar's local-server list as a fallback.

Pixel Office observes subagents; it does not create them. Start a task that
uses Codex collaboration/subagents. Employees will appear as those subagents
start working.

If the sidebar does not open automatically, open the local-server entry named
**Pixel Office · Офис субагентов** or visit:

<http://localhost:8791/>

Click an employee, not its speech bubble, to open the detail window. The
window updates in real time and contains the employee's task plus every output
message observed for that subagent.

## Manual and demo modes

The bridge has no npm dependencies or build step.

```bash
# Live mode: read Codex session logs and serve the office
node server/server.mjs --port 8791

# Demo mode: run a loop of scripted employees without a Codex task
node server/server.mjs --demo --port 8792

# Replay one root rollout together with its discovered subagent rollouts
node server/server.mjs --replay /path/to/rollout.jsonl --speed 20
```

Open <http://localhost:8792/> for the demo. To check whether the live bridge
is already running:

```bash
curl http://localhost:8791/api/health
```

## Claude Code

No setup or plugin is needed. The bridge also reads Claude Code transcripts
from `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`; override with
`--claude-dir`). Only sessions that run on this computer are visible; cloud
sessions are not. When both tools are in use, the most recently active session
is shown. Subagents that finished more than 30 minutes ago are skipped when the
bridge starts.

## Giving tasks to the boss

The office is read-only by default. Start the bridge with `--tasks` to let the
page start Claude Code for you:

```bash
node server/server.mjs --tasks /path/to/project
```

Open the plain local URL, sign in with the code from the file whose path is printed by the server, click the boss, then write a task, attach
files, and pick a folder. This needs a signed-in `claude` command, found through
`PATH`, `~/.local/bin`, or `--claude-bin`.

- Each task has a number, worn on the back by its subagents. When a new task starts,
  employees whose results you have read leave; unread ones keep waiting.
- Write below a result to ask or correct that employee. The same subagent resumes
  with its context, in the same folder and with the same limits.
- Give the next task without waiting: up to three run at once (`--parallel 1`…`6`),
  the rest wait in a queue. Tasks that edit files in the same folder run one by one.
  Each task can be stopped or removed separately. More tasks at once use up your
  Claude limits faster.
- The board and copies of attached files are gone when the server stops.
- The office stays empty until the boss gets a task and shows only the boss's
  subagents. Run without `--tasks` to watch other sessions.
- Agents have read access to code under the explicit `--tasks` workspace and the
  Pixel Office source. Edit mode writes only inside the chosen folder (select the
  workspace parent to edit multiple repositories). Shell, git, web access,
  project hooks and foreign MCP servers remain disabled. Archive permissions are unchanged.
- The folder picker discovers nested Git repositories (up to 100 and eight levels)
  and exposes "Код Pixel Office". The running office code cannot be edited directly.
  Use an independent clone or the PR mode, which edits a separate copy of the
  default branch on GitHub (requires git and signed-in gh). The original checkout
  is excluded from that PR task's code access; other authorized repositories can
  be read to understand dependencies. The owner reviews the diff before publishing.
- Use `code.roots`, `code.list`, and `code.search` to navigate and search approved
  source trees without touching Git metadata, protected secrets, or links.
  Searches are bounded and mark incomplete results. Read discovered files using Read.
- Requests require local authentication; the code is stored in
  `~/.pixel-office/auth/8791.key` for the default port (not printed in the URL).

### Permanent employees

With `--tasks` the office always has a team: a secretary at the entrance and
employees in their own offices. Subagents still come and go in the development room.

- The sample team is a secretary, a system administrator, a project manager,
  a technical architect, DevOps, cyber security, an analyst, an accountant, and three people in marketing. Edit names, roles, and instructions with the archivist’s clipboard opening the "Команда"
  button; 16 places (twelve in the common office, the accountant's room, three in marketing), stored in `~/.pixel-office/team.json` (`--team-file`).
- An idle employee starts no Claude process and spends nothing.
- Click an employee to give a task directly, or give it to the boss, who knows the
  roles and may delegate to them. A direct conversation continues later, also after
  a restart.
- Up to 10 files (25 MB together) can be attached to a message in any employee's window,
  for permanent employees and temporary subagents alike.
- A break (the button, or a request like "Отправь Алину на кухню на 5 минут") only
  moves the character and starts no Claude process.
- Free employees sometimes walk to the kitchen, the lounge, or a colleague. This is
  animation only and costs nothing; `--walk-every 60` slows it down, `0` turns it off.
- Permissions are the same as for the boss. Shell commands stay blocked, so the
  system administrator prepares commands but does not run them.


Role-based desk equipment is selected automatically from each employee's role. Eighteen vector variants cover common specialties, including developer, DevOps, QA, accountant, analyst, designer, marketing, security, AML and project lead. The same role uses the same style, empty desks stay generic, and changing a role changes the equipment without moving the desk. A project lead has the planning desk. The artwork can be regenerated with `python scripts/generate-workstations.py` (optional; not required to run the office).

QA and UX/UI design have permanent desks behind two rows of temporary desks in the development room; Support and AML share a separate room within the compact office. The secretary sits by the boss’s door, with a narrower hall and smaller living areas. The existing analyst is retained, and already-customized roles are not duplicated.

### Project rooms

In `--tasks` mode, click the checklist on the Project Manager’s desk to create a named room with a
project lead and 1–12 dedicated employees, plus a shirt colour. There can be up
to eight rooms. Rooms become square departments of the same building along the shared central
hallway, with a ready empty room beside them until the limit is reached.
The map fills the viewport. Navigate with the mouse wheel (zoom at cursor),
WASD/arrow keys, edge scrolling (toggleable), left/middle-button dragging and the
clickable minimap. Hide the navigation panel with its × or the bottom-left minimap icon,
and restore it using the same icon; the choice persists in the browser.
**Весь офис** fits the complete plan, and **На весь экран**
enters fullscreen. Select a room for its detailed view; the common office button
returns to the map. Click a person to assign an individual task; click the boss and select a project to assign a team task. Temporary project subagents appear in that room
as well. The project lead is a real permanent employee who can take planning
and coordination assignments. The existing task folder, permission modes and
parallelism limit still apply.

Use **Настроить** to change the room title, lead name, employee names/roles and
shirt colours (individual or shared). Rooms and staff are saved in the local
`team.json`; creating or editing them does not start Claude Code. Rooms organize
the visible team and task routing, not data access: the knowledge archive is
shared and file rights still depend on the selected folder and task mode.

To delete a project, open its room, choose **Удалить проект**, and type the
exact current room name to confirm. Its room, lead and all dedicated staff
are removed together from the local roster. Removal is blocked while any of
that project's jobs are active, queued, or publishing changes; unrelated rooms
can continue. The remaining layout compacts automatically. The task journal,
recorded ROI, archive, actual project files, conversations on disk, and PRs
are not deleted. The live roster removal is not undoable from the interface.



### Handing work over

When an employee is done, choose "Передать коллеге" in the window, or write "Отдай это
архитектору, пусть положит в архив". The permanent employee gets a new read-only task
with the result, the conversation, and the attached files, and can save to the archive.

### Knowledge archive

With `--tasks` all employees share an archive of project notes, decisions, documents,
and diagrams in `~/.pixel-office/archive` (`--archive FOLDER`), outside the projects.

- Agents search it before work and save what other tasks can use, in the read-only mode
  too. They reach it only through the tools of `server/archive-mcp.mjs` and cannot delete.
- Open it with the bookshelf in the archivist’s room: search, view, add
  files up to 25 MB, delete. Files can also be put straight into the folder.
- Replaced (up to 50 versions per document) and deleted files stay in `.history` and can
  be restored in the same window. Changes made outside the office are not recorded there.
- `.env`, key files, and texts that look like passwords or tokens are refused. The check
  does not catch everything and skips files put into the folder by hand.
- The page needs the key from the terminal. Files are not encrypted or backed up.

### Closed sections of the archive

The bookshelves in the accountant's room and in marketing open the `Бухгалтерия` and
`Маркетинг` folders of the archive. The same rules apply, but only the user, the boss, and the people of that department see it
(`server/sections.mjs`). Others get it for reading, for one task, when the user's message
asks for it openly, such as «посмотри в архиве маркетинга». A section is an MCP server of
its own; `server/section-guard.mjs` checks the subagents of the boss, and permission rules
keep the file tools out of the folder.

Attach a file to someone of the department and ask to keep it («сохрани договор в архив»):
the whole file goes to the section of that department, not to the project, and is there
for later tasks. The read-only mode is enough for that.

### Claude models

- The boss runs on Sonnet by default and picks a model for each temporary subagent: Haiku
  for simple parts, Sonnet for the main work, Opus for hard ones. Both can be changed for
  one task in the boss's window.
- Permanent employees use the model set in the "Команда" window. The sample secretary starts
  on Haiku, the architect and cyber security on Opus, the others on Sonnet. An employee's
  window can change it for one task.
- If a model is not available, Claude Code goes on with another one: Sonnet instead of Haiku
  or Opus, Opus instead of Sonnet. The task says so. There is no switch when a usage limit
  is reached: the task stops and says what to do.

### Reports: tokens spent

With `--tasks` a click on the folder on the secretary's desk shows
how many tokens were spent, by whom (the boss, each permanent employee, temporary
subagents), on which model, and on which task, for today, 7 days, 30 days, or all time.

- The numbers come from Claude Code's own transcripts, so counting spends nothing. "Spent"
  is new input plus output; tokens read again from the cache are shown separately.
- The sums are kept in `.usage` inside the archive folder and survive restarts and the
  deletion of old transcripts by Claude Code. Agents cannot find or change them through
  the archive tools.
- Tasks given before this feature are counted too if their transcripts still exist and can
  be recognized as the office's. Sessions you start yourself are not counted.
- This is neither a bill nor the remaining limit of a subscription.

Zoom with the mouse wheel and drag to move around.

## Architecture

```text
~/.codex/sessions/**/rollout-*.jsonl, ~/.claude/projects/**/*.jsonl
        |
        | incremental, read-only polling
        v
server/server.mjs
        | parses collaboration and subagent lifecycle events
        | exposes snapshot JSON and Server-Sent Events
        v
public/
        | Canvas 2D scene, animation state machine, bubbles, and result window
        v
Codex right sidebar or a regular browser
```

- The bridge uses only Node.js standard-library modules.
- The frontend uses plain HTML, CSS, JavaScript, and Canvas 2D.
- Updates follow complete messages written to rollout logs; they are not
  token-by-token streaming.
- The bridge reads Codex rollout files but does not write to `~/.codex`.

See [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) for the event formats, state
machine, rendering architecture, installation internals, asset pipeline, and
regression checklist.

## Data and security

Pixel Office reads recent `rollout-*.jsonl` files under
`~/.codex/sessions`. It also reads Claude Code transcripts under `~/.claude/projects`.
Those files can contain task prompts and subagent output.
All content routes (`/api/state`, `/events`, `/api/dudu/state` and boss APIs)
require a browser session. The server writes a per-launch pairing code to
`~/.pixel-office/auth/<port>.key`, not to stdout or a URL. Open the plain
local URL and paste the code into the local login page. The cookie is HttpOnly,
SameSite Strict, and expires after 12 hours or server restart. Only
`/api/health` (running boolean) is public. Read
[Security controls and limitations](docs/SECURITY.md) for the threat model.

The server listens on `127.0.0.1` only, checks Host and Origin, and rejects
cross-site browser requests. Never port-forward it or put it behind a public
proxy. A process with your own OS-level permissions can still access local
files; these controls are not isolation between processes running as you.

The bridge itself does not make outbound network requests; tasks given to the
boss run in Claude Code, which contacts Anthropic. The installer does write
the local marketplace and Codex configuration described in the Installation
section, and the running bridge updates the Codex sidebar's local-server
registry on a best-effort basis.

Recent Codex builds may encrypt the `message` argument passed to
`spawn_agent` in rollout logs. When that happens, Pixel Office cannot display
the full original prompt and falls back to `task_name` as the main task.

## Project structure

```text
pixel-office/
├── .codex-plugin/plugin.json       Codex plugin manifest
├── .mcp.json                       MCP server registration
├── skills/pixel-office/            Implicit invocation and sidebar behavior
├── server/server.mjs               Rollout parser, state bridge, SSE, static server
├── server/boss.mjs                 Runs tasks from the page (`--tasks`)
├── server/archive.mjs              Knowledge archive: files, versions, search
├── server/archive-mcp.mjs          The archive as tools for the agents
├── server/sections.mjs             Departments with a closed section of the archive
├── server/section-guard.mjs        Keeps the boss's subagents out of closed sections
├── server/handoff.mjs              Recognizes a request to hand work over
├── server/guard.mjs                Lets a reply reach only the chosen subagent
├── server/claude.mjs               Claude Code transcript reader
├── server/mcp.mjs                  MCP status tool and bridge bootstrap
├── public/                         Canvas office, windows, and generated SVG assets
├── tools/                          SVG generator for all pictures
├── docs/DEVELOPMENT.md             Architecture and development notes
└── install.sh                      Local marketplace and macOS installer
```

## Development

Run the deterministic demo on a separate port while editing the frontend:

```bash
node server/server.mjs --demo --port 8792
```

After changing plugin source, update the Codex cache and restart the bridge:

```bash
./install.sh
launchctl kickstart -k "gui/$(id -u)/ai.pixeloffice.bridge"
```

All pictures are SVG files drawn by one dependency-free script. To change the art,
edit it and run:

```bash
node tools/draw_assets.mjs
```

Run the tests with `node --test test/*.mjs`.

Use the demo and replay modes to verify employee click targets, output-history
updates, bubble anchors, delivery order, rest positions, recall, and failure
animations before opening a pull request.

## Current limitations

- Automatic installation, persistence, and sidebar registration are currently
  macOS-specific.
- Live mode follows the newest root Codex session tree rather than showing
  multiple sessions at once.
- Speech bubbles update once per complete logged message, not per token.
- If a subagent process disappears without a failure, interruption, or
  completion event in the rollout, it can remain shown as working because
  there is no inactivity timeout yet.
- Automatic sidebar opening depends on Codex host capabilities. The registered
  local-server entry and direct URL remain available as fallbacks.

## Troubleshooting

**The office opens but no employees appear**

Live mode only displays the newest Codex session tree, and that thread must
actually start subagents. Use demo mode to verify the UI independently.

**Port 8791 is already in use**

```bash
curl http://localhost:8791/api/health
lsof -nP -iTCP:8791 -sTCP:LISTEN
```

If the first command returns `{"running":true}`, the existing bridge is the
expected process and a second server is unnecessary.

**The installed plugin does not reflect source changes**

Run `./install.sh` again, then start a new Codex thread. Codex materializes a
plugin cache; editing this repository does not automatically update an
already-loaded conversation.

**The task window shows only a short task name**

The full `spawn_agent.message` may be encrypted in the local rollout. Pixel
Office uses `task_name` as the safe fallback.

**The LaunchAgent fails to start**

Inspect `~/Library/Logs/pixel-office.log`, then verify that `node` is available in your
shell and that port `8791` is free.

## Uninstall

Remove the materialized plugin and stop the persistent bridge:

```bash
codex plugin remove pixel-office@local-dev
launchctl bootout "gui/$(id -u)/ai.pixeloffice.bridge"
rm "$HOME/Library/LaunchAgents/ai.pixeloffice.bridge.plist"
```

Then remove the `[marketplaces.local-dev]` and
`[plugins."pixel-office@local-dev"]` sections from `~/.codex/config.toml` if
that marketplace is no longer used. The installer also created the sibling
`local-marketplace` directory; remove it only after confirming it contains no
other plugins you need.

## Contributing

Issues and focused pull requests are welcome. For behavior changes, include a
short reproduction and verify both demo mode and a real or replayed subagent
session. Keep generated assets and their source scripts in sync.

## License

Licensed under the [MIT License](LICENSE).

### Task journal and ROI
See [docs/JOURNAL.md](docs/JOURNAL.md) for the boss journal, weekly ranking and review rules.

### Secretary · ClickUp register and boss notes
See [docs/SECRETARY.md](docs/SECRETARY.md) for the local read-only task register and daily notes. The former Dudu avatar is replaced by the secretary delivering notes to the boss.


For isolated project file cabinets and their archivist, see [Project Archive](docs/PROJECT_ARCHIVE.md).
