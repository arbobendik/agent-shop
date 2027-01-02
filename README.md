# agent-shop

All your Claude Code sessions on one page, on this machine and on others: who manages whom, what each one is doing, when it
will be done, and five buttons to deal with it.

![The graph of all sessions, one session's chat and the newest picture it worked with](docs/screenshots/overview.jpg)

- **The management hierarchy as a graph.** Every agent stands below the one that manages it, or that started it.
- **Jump into any session.** A click opens its chat, running or ended. The chat is only a window: closing it changes
  nothing about the session.
- **See what they see.** Each box shows the picture the agent most recently made or looked at.
- **Every agent owes an ETA.** It stands large in the box, turns red and counts up once it is over, and a missing one is
  named, so you can bug those that are late or too conservative.
- **Tiling** for all open chats, pictures, PDFs and files.
- **Box select.** Draw a box around a group and use the five buttons on all of them at once.
- **Move agents between machines.** An agent goes to a stronger machine with its folder and its conversation, works on
  there, and comes home again. It stays in the same graph all the time.

## The five buttons

<img src="docs/screenshots/boxes.jpg" width="420" alt="Four agents: one is done, one stopped, one has 11 minutes left, one is 14 minutes over">

| Button | What it does |
|---|---|
| ✕ Kill | Ends the agent and deletes its records and its `.agent` folder, after a popup that lists every path |
| ⚠ Final warning | Sends it a last warning |
| 👍 Good job :) | Sends it praise |
| ⧉ Duplicate | Starts a second agent on the same task, below the same manager |
| ⇄ Swap | Duplicates the agent, hands its place and its people to the new one, kills the old one and informs the manager |

For a duplicate the agent writes down its own task and its manager checks the text. For a swap the manager also confirms
that the new agent works before the old one goes. Without a manager you do both.

![Six agents selected with a box, and the bar with the five buttons for all of them](docs/screenshots/select.jpg)

| To | Do |
|---|---|
| Select a group | Drag with the right mouse button, or Shift + drag. Ctrl + click adds one, Ctrl + A takes all, Escape none |
| Choose a manager, start a new conversation, move an agent to another machine | Right-click a box |
| Move and zoom | Drag, mouse wheel, arrow keys, `+` and `-` |

![Four chats and a picture side by side](docs/screenshots/tiles.jpg)

## Install

```sh
npm install                      # commit check, for development
./install.sh [HIERARCHY_FILE]    # installs the checked-out commit, run it again to update
```

It runs as a systemd user service at http://127.0.0.1:9000, for this machine only. It needs Claude Code in
`/opt/claude-code`, Node 26, git, curl, systemd and `waitpid` (util-linux). With Claude Code's extension in VSCodium a chat
shows the extension's full view, without it a simpler one.

A new installation only shows. To write in chats and to use the buttons, set both to `true` in
`~/.local/share/agent-shop/settings.json`. It counts at once:

```json
{"chat": true, "buttons": true}
```

## Other machines

Agents on another machine run in containers, each with an agent-shop of its own. Name the machine in `settings.json`, with two
programs that you provide:

```json
{"machines": {"NAME": {"connect": ["/path/to/program"], "carry": ["/path/to/program"]}}}
```

| Program | What it is for |
|---|---|
| `connect` | Reaches the containers there. With it their agents stand in the graph, and chats and buttons work as for those here |
| `carry` | Takes an agent's files there and back. With it "Move to NAME" and "Move home" stand in the menu of a box |

- The name of the machine stands at the box and at every chat and file from there.
- Before a move a popup shows what goes, how long it takes, which processes end and what stays.
- An agent never runs on both machines. Until the other side has everything you can call the move off, and the agent goes on
  where it was.
- Git hooks and settings that come home changed wait for your yes before they count here.
- While a machine can't be reached its agents stay in the graph as last heard, and a line above says since when.

[docs/service.md](docs/service.md) says what the two programs have to do.

## Files

In `~/.local/share/agent-shop`:

| File | Content |
|---|---|
| `settings.json` | The two switches, the other machines, and `environment` for the sessions the service starts |
| `hierarchy.json` | Who manages whom, where it isn't simply the session that started the other |
| `backgrounds/SESSION-ID.json` | An agent's ETA, a line and a picture, written by the agent itself |
| `backgrounds/SESSION-ID.html` | A background the agent draws itself, shown without scripts and network |

The service doesn't tell agents about the ETA, so put it into their instructions. The id is in their environment as
`CLAUDE_CODE_SESSION_ID`, and every part can be left out:

```json
{"eta": "23:45", "text": "Third of five tests", "bad": false, "picture": "/absolute/path.png"}
```

Everything else there is the service's own memory. Its log is `journalctl --user -u agent-shop`.

## Remove

```sh
systemctl --user disable --now agent-shop
rm -r ~/.config/systemd/user/agent-shop.service ~/.local/share/agent-shop/app
systemctl --user daemon-reload
```

Data and running sessions stay. `systemctl --user stop 'agent-shop-panel-*'` ends the chats' background processes, and
`rm -r ~/.local/share/agent-shop` deletes the data.

## Limits

- Other websites are kept out, but any program of the same user can read the page's secret.
- VSCodium doesn't check whether a session already runs elsewhere, so opening a running one there can start a second
  process on it.
- Errors and failed tests are counted over the two hours before a session's last entry, without those of subagents.

## Development

`server/` is the service, `page/` what the browser gets, `panel/` runs the extension's full view. `npm test` runs the
tests. Commit messages are one line, `<feat|chore|fix|wip>(<feature>): <summary>`.

[docs/service.md](docs/service.md) describes every rule in detail, [docs/features.md](docs/features.md) what a chat keeps
of the extension.
