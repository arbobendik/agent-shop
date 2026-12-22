# agent-shop in detail

A local service that shows all Claude Code sessions on this machine and how they relate to each other, and lets their owner steer them.

## Install

`./install.sh [HIERARCHY_FILE]` copies the checked-out commit to `~/.local/share/agent-shop/app` and runs it as the user service `agent-shop`, from now on at every login. Run it again to update. The page is at http://127.0.0.1:9000 and loads itself anew after an update. Sessions go on meanwhile. It needs Claude Code in `/opt/claude-code`, Node 26, git, curl, systemd and `waitpid` (util-linux); for the full view of a chat also Claude Code's extension in VSCodium. Without the extension a chat shows the conversation in a simpler view.

In `~/.local/share/agent-shop`:

- `settings.json`: `{"chat": false, "buttons": false}`. `chat` allows writing in chat windows, `buttons` the five buttons and choosing a manager; what is false or missing, the service refuses. A change counts at once, without a restart. Switched off, `buttons` stops a copy, swap or deletion at its next step, and `chat` keeps a waiting message from being sent.
  `"environment": {NAME: VALUE}` there is given to every session the service starts, also one that a message wakes up. Such a session also compacts its context at 700,000 tokens. Model, effort and permission mode are always those the session had; its effort outranks the one in Claude Code's own settings. All this doesn't concern a session that the owner wakes by writing in the full view of its chat: the extension starts that one, with his settings of the extension in VSCodium.
- `hierarchy.json`: `{"teamsFolder": FOLDER, "teams": {FILE: MANAGER-ID}, "parents": {SESSION-ID: MANAGER-ID or null}}`. A team file has lines of the form `workspace session-id`; `parents` outranks the team files. Neither is needed: a session that another one started stands below that one by itself.
- `starters.json`: which session started which, written by the service. Claude Code gives a program that a session starts that session's id; the service reads it from each new process and keeps it, because it is gone when the process ends. The first starter stays, unless it doesn't exist any more and another session starts this one again. Nobody is noted for a session that was first seen open in VSCodium or a terminal, or that the service started. What is set by hand comes first, then a team file whose manager still exists, then the starter.
- `backgrounds/SESSION-ID.html`: what a session shows as its background, up to 256 KB, without scripts and network.
- `backgrounds/SESSION-ID.json`: what a session says of itself for its box, drawn by the page: `{"eta": "23:45", "text": "Third of five tests", "bad": false, "picture": "/absolute/path.png"}`. Each part can be missing or null. `eta` is a time of the day, or a moment such as `"2026-12-22T23:45+01:00"`; `text` one short line, `bad` when it is bad news; `picture` a png, jpg, gif, webp or avif of at most 32 MB and 50 million pixels, shown anew whenever the file changes. Written beside and renamed, it is never seen half. What can't be used stands in the box in words. The session's id is in its environment as `CLAUDE_CODE_SESSION_ID`.
  Without the file, or without a picture in it, the box shows what the service finds in the conversation itself: the newest picture the session has read or got from a tool, and what it does just now or said last.

- `jobs`, `kept`, `locks`, `panel`, `starts`: what the service itself remembers, such as unfinished copies, messages that wait, and drafts in chats. `USER-via-agent-shop` is the folder in which the messenger (below) runs.

Log: `journalctl --user -u agent-shop`. Remove it, keeping its data:

    systemctl --user disable --now agent-shop; rm -r ~/.config/systemd/user/agent-shop.service ~/.local/share/agent-shop/app; systemctl --user daemon-reload

Sessions that run in a chat of the page go on after that, each folder in a background process of its own; `systemctl --user stop 'agent-shop-panel-*'` ends them, their conversations stay. `rm -r ~/.local/share/agent-shop` removes the data, too. Claude Code's own files aren't touched by any of this.

## The page

Every session is a box below its manager. The rim shows its state: working, idle, needs an answer, stopped in the middle of a turn, ended. The card on it has the title and four numbers the service reads itself: errors, failed tests, the age of the background, the time since the last activity. Ended sessions are hidden behind a button above, unless they have a manager or workers or a copy or swap of theirs is open.

A click on a box opens its chat at the side, as many as wanted; the border between can be moved. A chat is only a window: opening, closing or reloading it, or closing the browser, changes nothing about the session. The right mouse button on a box opens a menu: its chat, a new conversation in its folder (while `chat` is on), and choosing its manager (while `buttons` is on). A new conversation is an empty chat; only its first message starts a process and makes a session, and a reload of the page before that loses what was typed. By keyboard: arrows go from box to box, `+` and `-` zoom, F6 goes round between the graph and the chats.

The five buttons: delete the session (below), a last warning, praise, copy, swap (below). The texts of the warning and the praise are fixed.

## Messages

A living session gets a message from a short-lived real session of Claude Code, the messenger, which the service starts for this one message and which has no other tool than `SendMessage`; the text is put in by a hook, word for word, and never passes through the model. An ended session is started again with the message, with its folder, model, effort and permission mode. The service calls a message delivered only when it stands in the session's transcript. A living session sees it as a message from another session, not as typed by its user, so it can't approve anything there, such as a merge, an install or a purchase; only words typed in the session itself or sent as its user's own can. A session that asks for permissions holds it back, and the page says so. "Send as mine when its turn ends" below the chat of a headless session whose process ends with its turn keeps a message until its process has ended and then starts the session again with it, so that it is the user's own input. Until then it stands there and can be taken back or sent at once.

## Deleting a session

The popup lists every path that goes and everything that stays, with its reason. Confirmed, the service ends exactly that process, deletes only what stood in the list, looks whether all is gone, and tells the session's manager. If the list has changed since, nothing happens and the new one is shown. It deletes the conversation with its subagents, its file history and temporary files, its background and its entries in Claude Code's own lists; its lines in `~/.claude/history.jsonl` are emptied in place. `FOLDER/.agent` goes when no other running session and none of a team works in that folder; if ended sessions used it as well, the popup asks; git checkouts inside it and what git tracks stay, links go as links and never what they lead to. Folders of his own in there that only lack the right to write get it for the deletion; what he can't read, what belongs to another user and what is mounted stays, and the popup says so before. The answer counts what went. If something couldn't go that the popup hadn't said, the conversation stays, the box names each path with its reason and the programs still at work there, and "Try again" makes a new list. Always left: everything in the folder outside `.agent`, the folder's `memory` in Claude Code, its line in a team file, what VSCodium remembers of it, and programs that the session left running.

Before the list and again before the deletion the service reads the session's folder anew from the session's own transcript, apart from its other reading. If that says something else than the service holds, or can't be read, nothing is listed or deleted, and the reason stands there.

## Copy and swap

Copy: the session writes an updated version of its original goal prompt, its manager vets it, and the service starts a new session with the approved text, with the same folder, model, effort and permission mode; `folder: /absolute/path` as the first line of the approved text names another folder. Swap: the manager holds the session to reciting only its instructions, verifies the text, and confirms that the new session works; then the old one is deleted as above. `FOLDER/.agent` stays, because the new session goes on working there; only a box in the popup, not ticked by default, has it deleted, too, and even then what was made or changed there after the new session's start stays. Before the new session is confirmed, the job's record in `~/.local/share/agent-shop/jobs` says under `willDelete` and `willStay` what will really go and what not; the manager gets its place, the owner sees the same list. If the approved text names another folder, the owner is asked before the old folder's `.agent` goes. Without a manager the owner checks the text and confirms. The manager's approval and confirmation count only when its own transcript shows that it wrote them itself. Claude Code can write that down long after the file, so the job waits for it as long as it can still come; only then is the owner asked, and if it comes after all, the question goes away and the job goes on. Each step stands at the box and survives a restart of the service; it can be called off at any moment until the deletion begins, and whoever has heard of it is told. If the turn of the session or its manager is over without the text, the owner sees its last words and can ask again, ask with an input of his own where the process ends with the turn, or write the text himself; the same after 30 minutes. Nothing is decided by itself.

## Limits

- VSCodium itself doesn't check whether a session is already running elsewhere, so opening a running one there can still make two processes.
- Websites are kept out; any program running as the same user could read the page's secret or delete files by itself.
- Errors and failed tests are counted over the two hours before a session's last entry. A failed test read in someone else's log counts, too. Results of test programs whose form the service doesn't know are missed. Errors inside subagents aren't counted.
