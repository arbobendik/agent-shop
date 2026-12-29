# What the chat in the page keeps of Claude Code's extension for VSCodium

The full view of a chat is the installed extension itself, version 2.1.321. `panel/host.js` runs its program with a replacement for the editor's interface (`panel/vscode.js`), and its own view stands in a frame of the page. So most features aren't rebuilt here: they are the extension's own code. This list says what was seen to work, what works differently and what is missing.

Tested, unless something else is said, means: used once or more in the real view, in headless Firefox or Chromium, on throwaway sessions with Haiku, by the session that wrote `panel/` (worker 3), on Dec 22, 2026. "No" means that nobody has tried it here.

## The conversation

| Feature | How it is kept | Tested |
|---|---|---|
| Open, reload and close a chat | Only a window: nothing starts and nothing ends, the text comes from the session's file. 13.6 MB of it are there after about 2 s | yes |
| A chat that doesn't come | The simpler view with the text stays until the full view has its conversation. After 10 s without it the chat says so, with "Try again", which loads only the window anew. A chat that missed something while the page was cut off loads anew by itself and stands where he read | yes, with conversations of 60, 47, 37 and 8 MB |
| Automatic archiving of old sessions | Switched off here, whatever the editor's setting says: looking at a chat changes nothing | yes |
| Write, streamed answer, stop, a message while Claude works | The extension's own | yes |
| A chat of a session that another process runs | Reads along; what he writes arrives there as a message from another session. Stopping, answering its questions and changing its model are only possible where it runs, and the chat says so | yes |
| Another process takes the session at the moment he sends | His words come back into the box with the reason; the chat reads along | yes, also by worker 1; `tests/panel-refused.test.js` |
| The same chat in two windows | The later one has it, the other offers "Use it here" | yes |
| Unsent words | Outlive reloading and closing, also those typed while the service is away for an update. A message sent in that moment comes back into the message box | yes |
| Permission questions, also over a reload; "allow all edits" | The extension's own | yes |
| Model, effort and permission mode of an ended session, or of one that another process runs | The button shows the session's own, not his defaults, and an ended session wakes with them. The extension alone would take his defaults, or what his wrapper program names; it says nothing of the session's own when it starts the program. A new conversation has his defaults | yes, with a stand-in for the API that notes what is asked for |
| Choosing another model or effort | The extension's own: as in VSCodium it is written into `~/.claude/settings.json` and so becomes the default of new conversations. Here it also stays with the session when its process ends before the next message | yes |
| Permission modes: Manual, Edit automatically, Plan, Auto, Bypass | The extension's own | yes; Auto and Bypass seen in the list |
| Plan with its preview | The preview is a tile beside the chat | yes; comments on a plan: no |
| Writing to an ended session before the full view is there | The words wait in the simpler view ("Waking the session") and wake the session in the full one | yes, with a stand-in for the API |
| Questions with choices | The extension's own. After a reload of the page the same question stands there once | yes |
| Changes to files | The view shows them inside the chat, as in a tab of VSCodium; accepted or refused there as a whole | yes |
| Accept or refuse a change piece by piece | Missing: only the editor's own window for changes has it | – |
| Tool calls, subagents, commands in the background | The extension's own | yes |
| Pasted picture, attached file, @-mention of a file | The extension's own | yes |
| Copy answers and code | Through the browser's clipboard; if it refuses, the text stands beside the chat to copy | yes |
| Links | Open in a new tab of the browser | yes |
| Bookmarks | The extension's own, also after a reload | yes |
| Side question (`/btw`) | The extension's own | yes |
| Rename (`/rename`) | The extension's own; the box and the tile show the new name | yes |
| Rewind | The extension's own | the code yes; the conversation, alone or with the code, no |
| Fork a conversation | The fork gets a tile and a box of its own | yes |
| Clear conversation | The chat goes on as the new session, the old one stays in the graph | yes, three times in a row |
| `/context`, `/compact`, model, effort | The extension's own | yes |
| Export: copy, save | The browser saves the file. Does nothing while the session has no running process | yes |
| Thumbs up or down for an answer | Would send it to Anthropic | no |
| Dictation | Needs the microphone | no |

## The command menu

Attach file, mention file, clear, rewind, bookmarks, export, model and effort are above.

| Entry | How it is kept | Tested |
|---|---|---|
| Account & usage, output styles, hooks, permissions, status, sandbox, instructions, Claude Design, Claude in Chrome | The dialogs open. Some need the session's running process and otherwise say so | opened, nothing changed in them |
| MCP servers, manage plugins | Only while the session's process runs. Without one the list of plugins says no more than "couldn't be loaded"; it works after the next message | opened; nothing installed |
| Open Claude in terminal | A tile beside the chat; Konsole opens only when he clicks there | the tile yes, Konsole itself no |
| General config… | Says that these are VSCodium's settings and where to change them | yes |
| Focus view | Hides tool calls | yes, by the setting |
| View help docs | The link stands above the chat | yes |
| Report a problem | The dialog opens | opened, not sent |
| Switch account, sign out | Would sign out all sessions on this computer | no |
| Memory, Ultracode, Remote Control, switching models when a message is flagged | The extension's own | no |
| Slash commands, 52 in the menu | The extension's own | `/btw`, `/rename`, `/context`, `/compact`; the others, such as `/fast`, no |

## Beside the chat

| Feature | How it is kept | Tested |
|---|---|---|
| Pictures he clicks (png, jpg, gif, webp, avif, svg) | A tile beside the chat: the whole picture, a click for its real pixels, the wheel for any size, drag to move. A new version on disk takes its place at once, zoom and place stay. At most 100 MB; svg only as a picture, so nothing in it runs One with more than 50 million pixels is refused, because it could take several GB of memory; an SVG has no such limit | yes |
| PDFs he clicks | A tile with Firefox's own viewer: pages, zoom, search. Scripts in it reach nothing, a click on a link does nothing; a middle click opens the link in a new tab. A new version waits for a click, because it starts at its first page. At most 100 MB. Chromium can't keep a link in a PDF from replacing the whole page, so it shows a sentence instead | yes; print and save in the viewer: no |
| Other files he clicks (data, archives, texts over 5 MB, a pipe) | A tile with name, size, path and "Copy its path", or a sentence why not | yes |
| Open a file in its program | A button with the program's name, only for pictures, PDF, sound, video, archives and office documents without macros, known by ending and content; not for svg, fonts, 3D and Blender files, or anything that could be run | the button yes, the programs themselves no |
| Paths in the simpler view | A path in a message, a code mark, a tool's step or a result is a link and opens the same tiles; one that isn't whole counts from the session's folder. A text follows its file there and stands at its line | yes |
| Files he clicks, changes of a turn | Tiles beside the chat, read only, with "Open in VSCodium" | the tiles yes, VSCodium itself no |
| Notices, questions and choices of the extension | Above the chat | yes |
| Commands Claude wants to run in a terminal | The command stands there; it runs in Konsole only when he clicks | the tile yes, Konsole itself no |
| The open file and the selected text as an attachment; Alt+K | Missing: the page has no editor. Mention the file with @ | – |
| Errors that VSCodium's languages report | Missing: Claude hears of none | – |
| The Python environment of VSCodium | Missing | – |
| Jupyter notebooks, comment threads in a file | Missing | – |

## Conversations

| Feature | How it is kept | Tested |
|---|---|---|
| List of sessions, unread marks, groups, archive | The graph shows every session of the computer instead; groups, unread marks and the archive are missing | the graph yes |
| Several sessions at once | Drag with the right mouse button (or Shift + drag) around them, then the bar below: warning, praise, deletion, copy and swap for all. A click with the right button on a box opens its menu | with made-up sessions |
| New conversation in a folder | From the menu of a box (right mouse button), and "New session" in a forked chat, where the extension has that button. An empty chat; the session begins with his first message. After a reload of the page the empty chat isn't shown any more and what he typed in it is gone; its folder's background process stays, and asking for a new conversation there shows the same empty chat again | yes |
| Reopen a closed session | A click on its box | yes |
| Open another folder | Not possible here; the chat says so | no |
| Commands of the editor's palette: show logs, open the walkthrough, focus the last message, install a plugin from a link, add a tab to a group | Missing: the page has no palette. The log is in `journalctl --user -u 'agent-shop-panel-*'` | – |
| Create a worktree | Not tried; the extension would open its folder in a new window, which isn't possible here | no |
| Update of the extension | Through VSCodium. The next chat process uses the new version; what it asks of the editor and we lack is written to the log and to `GET /api/panels` (`missing`). For 2.1.321 that is eight names, all for notebooks and comment threads | the check has a test; no update has come yet |

## Settings

VSCodium's `settings.json` is only read, and a change counts at once. What the chat itself changes is kept in agent-shop's own folder and outranks it.

| Setting `claudeCode.` | Tested |
|---|---|
| `environmentVariables`, `claudeProcessWrapper`, `allowDangerouslySkipPermissions`, `initialPermissionMode` | yes; his own values, too |
| `useCtrlEnterToSend`, `spinnerVerbs` | yes |
| `showMessageTimestamps`, `focusView` | yes, changed while the chat was open |
| `respectGitIgnore`, `scrollToBottomOnSend`, `hideOnboarding`, `disableLoginPrompt`, `continueAfterReload`, `archiveInactiveSessions` | no |
| `preferredLocation`, `lockEditorGroups`, `useTerminal`, `autosave`, `attachOpenFile`, `attachSelection`, `usePythonEnvironment` and the two for shortcuts | without effect: they are about the editor's window |

His wrapper runs for sessions, not for commands such as `claude plugin`, which don't know its options.

## Shortcuts

| Shortcut | Here | Tested |
|---|---|---|
| Ctrl+Escape, to and from the message box | The same, also F6 | yes |
| Shift+Tab, `/`, `@`, Escape in the chat | The extension's own | yes; Shift+Tab by worker 1 |
| Ctrl+Alt+F focus view, Ctrl+Shift+Escape new tab, Ctrl+N new conversation, Ctrl+Shift+T reopen | Missing; the browser has its own meaning for some of them | – |

## Limits

- One background process for each folder with an open chat, 130 to 230 MB each. It ends when its last chat is closed and no session runs in it.
- Each session of the full view runs in a systemd unit of its own. When the background process ends, crashes or is ended for memory, the session finishes its running turn and ends; a question it asks then can't be answered. Jobs and other sessions that it left running go on.
- After an update of agent-shop a background process with the older code is replaced at the start of the service, or as soon as no session runs in it any more: a session that waits idle keeps it. Nothing is ended for that. The chats open again by themselves within about three seconds, with what he typed, his place and the files beside them. Processes from before this was built keep only what he typed. They also stay as long as anything runs that a session has left there.
- A session that is woken in the full view, also by words from the simpler one, gets VSCodium's settings, not those of agent-shop for sessions it starts itself.
- Pictures in a message that couldn't be delivered don't come back, only its text.
