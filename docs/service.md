# agent-shop in detail

A local service that shows all Claude Code sessions on this machine and how they relate to each other, and lets their owner steer them.

## Install

`./install.sh [HIERARCHY_FILE]` copies the checked-out commit to `~/.local/share/agent-shop/app` and runs it as the user service `agent-shop`, from now on at every login. Run it again to update. The page is at http://127.0.0.1:9000; reload it after an update. It needs Node 26, git, curl, systemd and `waitpid` (util-linux).

In `~/.local/share/agent-shop`:

- `settings.json`: `{"actions": false}` makes the service read-only: it refuses everything that sends, starts, copies or deletes.
- `hierarchy.json`: `{"teamsFolder": FOLDER, "teams": {FILE: MANAGER-ID}, "parents": {SESSION-ID: MANAGER-ID or null}}`. A team file has lines of the form `workspace session-id`; `parents` outranks the team files.
- `backgrounds/SESSION-ID.html`: what a session shows as its background, up to 256 KB, without scripts and network.

Log: `journalctl --user -u agent-shop`. Remove it, keeping its data:

    systemctl --user disable --now agent-shop; rm -r ~/.config/systemd/user/agent-shop.service ~/.local/share/agent-shop/app; systemctl --user daemon-reload

## Limits

- VSCodium itself doesn't check whether a session is already running elsewhere, so opening a running one there can still make two processes.
- Websites are kept out; any program running as the same user could read the page's secret or delete files by itself.
- Errors and failed tests are counted over the two hours before a session's last entry. A failed test read in someone else's log counts, too. Results of test programs whose form the service doesn't know are missed. Errors inside subagents aren't counted.
