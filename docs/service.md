# agent-shop in detail

A local service that shows all Claude Code sessions on this machine and how they relate to each other, and lets their owner steer them.

## Install

`./install.sh [HIERARCHY_FILE]` copies the checked-out commit to `~/.local/share/agent-shop/app` and runs it as the user service `agent-shop`, from now on at every login. Run it again to update. The page is at http://127.0.0.1:9000; reload it after an update. It needs Node 26, git, curl, systemd and `waitpid` (util-linux).

In `~/.local/share/agent-shop`:

- `settings.json`: `{"chat": false, "buttons": false}`. `chat` allows writing in chat windows, `buttons` the five buttons; what is false or missing, the service refuses.
  `"environment": {NAME: VALUE}` there is given to every session the service starts, also one that a message wakes up. Model, effort and permission mode are always those the session had; its effort outranks the one in Claude Code's own settings.
- `hierarchy.json`: `{"teamsFolder": FOLDER, "teams": {FILE: MANAGER-ID}, "parents": {SESSION-ID: MANAGER-ID or null}}`. A team file has lines of the form `workspace session-id`; `parents` outranks the team files.
- `backgrounds/SESSION-ID.html`: what a session shows as its background, up to 256 KB, without scripts and network.

Log: `journalctl --user -u agent-shop`. Remove it, keeping its data:

    systemctl --user disable --now agent-shop; rm -r ~/.config/systemd/user/agent-shop.service ~/.local/share/agent-shop/app; systemctl --user daemon-reload

## Messages

A living session gets a message from a short-lived real session of Claude Code, the messenger, which the service starts for this one message and which has no other tool than `SendMessage`; the text is put in by a hook, word for word, and never passes through the model. An ended session is started again with the message, with its folder, model, effort and permission mode. The service calls a message delivered only when it stands in the session's transcript. A living session sees it as a message from another session, not as typed by its user; a session that asks for permissions holds it back, and the page says so. A message can also wait for the end of a headless session's turn: when its process has ended, the session is started again with it, so that it is the user's own input.

## Deleting a session

The popup lists every path that goes and everything that stays, with its reason. Confirmed, the service ends exactly that process, deletes only what stood in the list, looks whether all is gone, and tells the session's manager. If the list has changed since, nothing happens and the new one is shown. Its lines in `~/.claude/history.jsonl` are emptied in place. `FOLDER/.agent` goes when no other running session and none of a team works in that folder; if ended sessions used it as well, the popup asks; git checkouts inside it and what git tracks stay, links go as links. Programs that the session left running aren't ended.

## Copy and swap

Copy: the session writes an updated version of its original goal prompt, its manager vets it, and the service starts a new session with the approved text, with the same folder, model, effort and permission mode; `folder: /absolute/path` as the first line of the approved text names another folder. Swap: the manager holds the session to reciting only its instructions, verifies the text, and confirms that the new session works; then the old one is deleted as above. Files in `FOLDER/.agent` that were made or changed after the new session's start stay. Without a manager the owner checks the text and confirms. Each step stands at the box and survives a restart of the service; it can be called off at any moment until the deletion begins, and whoever has heard of it is told. If the turn of the session or its manager is over without the text, the owner sees its last words and can ask again, ask with an input of his own when its turn ends, or write the text himself; the same after 30 minutes. Nothing is decided by itself.

## Limits

- VSCodium itself doesn't check whether a session is already running elsewhere, so opening a running one there can still make two processes.
- Websites are kept out; any program running as the same user could read the page's secret or delete files by itself.
- Errors and failed tests are counted over the two hours before a session's last entry. A failed test read in someone else's log counts, too. Results of test programs whose form the service doesn't know are missed. Errors inside subagents aren't counted.
