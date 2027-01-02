# Changelog

All notable user-visible changes to gact-tui are documented here.
Internal refactors that don't change the contract or the rendered
UI aren't tracked.

## Unreleased

### Added

- Export to PDF is in the Download menu of a workspace's Markdown and HTML files too.
- An HTML file's own tab can be gone back to: it opened the browser again each time.
- An amount of money or code after a dollar sign is no longer shown as a formula in Markdown.
- A Markdown file is read with its Mermaid diagrams drawn and the pictures beside it in the
  workspace shown, where the one was source and the other "Image blocked". Ticked tasks are easy to
  tell from open ones. Its PDF is the same rendering: formulas, diagrams, tasks and footnotes are
  drawn and the front matter is left out.
- A plugin's page is given to the agent as the person has it: an empty or missing picture, a video
  or an odd character no longer makes it blank, scrolled parts show what is on screen, and fonts
  of the page's stylesheets are kept. What is left out is said.
- A document in a script the computer has no font for says so above its PDF: which script, how many
  characters show as question marks, and a free font to install. Once the font is there, Render
  again makes the PDF anew and keeps the comments on their words.
- In CLIO Desktop a shell command in a reply has Run in terminal beside Copy: it opens the
  conversation's terminal and puts the command at the prompt. Enter stays yours. While that
  terminal runs something, in PowerShell and cmd too, the command goes to a new one.
- Edit, on a message you sent: the text is edited in its place, and after one question the
  conversation goes back to before it and the edited message is sent.
- Your prompts (Ctrl Shift H): the prompts you saved with Ctrl S, in every conversation, then the
  messages you sent in this one, searchable. Up in an empty composer brings back your last message.
- A prompt saved with Ctrl S stays until you delete it, and the text you were writing in a
  conversation is there again after a restart.
- A plugin's tab that reads the answers aloud or listens is there in a new conversation before its
  first message, and what is said to it is sent as that message. A canvas enlarged over the new
  conversation stays over the conversation it becomes.
- A canvas enlarged over the conversation shows what the conversation asks at its top: a question
  whether the agent may run a command no longer waits out of sight.
- The field of a plugin's key has an eye that shows what was typed.
- HDF5 files open in the viewer of the `hdf5` plugin. It does what the built-in one did, and: it
  opens artifacts and attached files too, the agent can look at it, a person can comment on a
  region of it, PNG, NumPy, TIFF and CSV are under Download, and the settings of its plots
  hold in the desktop app and the browser alike. A link into a file outside the workspace asks.
- 3D files (STEP, STL, 3MF, OBJ, PLY, glTF) open in the viewer of the `cad` plugin. It does what
  the built-in one did, and: how a file was left is found again after its tab was closed, a part
  that is picked can go into the message, a large STEP file is read without holding the page, and
  attached files open in it too. The app no longer carries the STEP reader.
- Where the plugin of an HDF5 or a 3D file is missing, the file says so and offers to install it.
- A line above a document's PDF says which characters no font on the computer has and what the
  document has that the PDF does not show, with the full list behind Details. A Markdown or HTML
  file exported to PDF says the same in a notification.

### Fixed

- Download stays in a file's toolbar whatever the length of its title: the title shortens first,
  then Open, Copy and the other controls move into File actions.
- A selection sent with a message shows in the message as the composer showed it, "11 selected
  points of 30", with your comment after it when you wrote one. Editing the message or bringing it
  back to the composer has only your own words.
- A CSV that begins with comment lines (`#`, `%`, `//`) opens as its table: the comments are counted
  below it and can be read there. Semicolons, tabs and bars are found as separators, and `.tsv`
  files open as tables too. Cells show their digits as the file has them, without thousands
  separators, so a year is 1958 and a station stays 007.
- On Windows, a command the agent runs can no longer read the memory of the desktop app, which
  holds the server's access key, or end the app.
- A plugin's page that names a property with no value in a call (`{ face: picked.face }` with
  nothing picked) is no longer refused with "must be a JSON value".
- A question about a plugin calls it what its card does, not its id read as words.
- Typing `@run.h5::/` on a file that holds a table of records no longer closes the workspace.

### Changed

- An exported conversation shows a study with the page of the Science log itself, as it was left.
  The app no longer carries a copy of that page, nor rows for the log's tools: a plugin says what
  the row of its tool names. An export opens on the tab of the plugin that kept something in it.
  Without scripts, what a plugin keeps reads as a section of the page.
- Document previews no longer use LibreOffice: the setup list shows "Document previews" in its
  place, and the installer no longer reads or stops its files.
- A document preview that waits for the document tools shows how far they are and keeps it on
  screen while it asks again.
- A document that could not be converted says why: a password, a damaged or empty file, a file
  that is too large, or a conversion that took too long.

## [0.17.0] - 2026-12-22

### Added

- Sign-ins and API keys live in the OS token vault, with an encrypted vault option,
  unlock and reset, sharing to other machines, and one sign-in flow for providers,
  storage, Obsidian and MCP servers.
- The Science tab is redesigned with Map, Findings, Checks and How we know, report
  progress, and entry links in chat.
- Compute is redesigned on the A2UI 0.9.12 components, with a Stop action, a status
  line and a live site list.
- The flow view shows paired lanes, collapsible turns and follow-up input.
- Session export streams large sessions as pieces and can omit document content or
  images; HTML export opens offline.
- Telemetry and policy settings, with a policy wizard in Hub admin.
- The model picker groups Claude Code families and offers a 1M or 200K context choice.
- Connector cards say when a connector is not available on this computer, and why.
- A running shell command can be sent to the background.

### Fixed

- Inline A2UI images load on screen, off screen and in virtualized lists.
- Report tables wrap prose cells inside the document panel and keep IDs, dates and
  versions unbroken.
- An operation the scheduler never received shows no job card.
- STL and other unitless 3D formats are no longer assumed to be in millimetres.

## [0.16.1] - 2026-12-14

### Changed

- Runs and Activity polish from rounds 13 to 16: run cards group each operation
  under its run id, compute rows and run cards show scheduler and JARVIS state
  with human wording, and session rows show the wake trigger after a wake.
- Compute rows needing sign-in are surfaced in Needs you, and sign-in rows show
  how long a link has been down.
- The Runs toolbar and compute views keep their layout and labels readable on
  narrow windows, including Greek placeholder text in endpoint dialogs.

### Fixed

- Compute's Add endpoint avoids a synchronous setState warning by deferring the
  connect-site action.

## [0.16.0] - 2026-12-10

### Added

- CLIO School adds interactive walkthroughs in an isolated practice space: The
  basics, The side panel, Model providers and servers, Extensions and
  marketplaces, Remote tools and Relay Compute, and (in Desktop) Deploy to a
  remote machine. Tutorials open automatically once on first visit to each
  feature and can be replayed or toggled in Settings > CLIO School.
- The Automations tab lists scheduled runs with a detail view and Run now.
- A2UI surfaces can show a before and after compare slider, a step by step
  walkthrough with a 3D model view, and one shared Connect card for storage
  sources, model providers and remote MCP servers.
- Links and sign-in pages open in the in-app browser.

### Changed

- Activity and Runs: run states are capitalized, questions sit on one row with
  their plain text as the title, file writes fold into the tool row that made
  them, an Edit file permission shows a compact before and after, Run detail
  renders the prompt as Markdown with one live duration, and the Runs toolbar
  wraps on narrow windows.
- The offline banner no longer flickers, the outline opens as a popover, and
  long scope names wrap on narrow windows.
- Settings: the Extensions, Tools and Agents pages group shipped plugins, show
  readable tool names, and load a server's tools on request.
- Flow Explorer shows human titles, a true timeline and honest outcomes.
- Marketplace updates run in the background with Reload actions and a Trust
  status.
- Tutorial replay and auto-start controls moved from Settings > General to
  Settings > CLIO School.
- The vendored A2UI catalog follows clio-schemas 0.9.6, which accepts model
  provider rows on the Connect card.

## [0.15.1] - 2026-12-08

### Added

- A picker can show its items as a sortable table with a search box, per-column
  filters and collapsible groups; a group opens when a search or filter matches
  inside it. Compute's plugin dialogs pick from it.
- A text field can wait for a choice: until it is picked, the field and its help
  line are shaded and inert, as Compute's spending limit is.

### Changed

- The vendored A2UI catalog and generated types follow clio-schemas 0.9.1.

## [0.15.0] - 2026-12-07

### Added

- A 3D view takes a literal camera the agent can aim, reports its frame, bounds and
  where each named part sits, and a mark over a model names the parts under it.
  CAD and mesh artifacts open in the 3D view.
- A2UI surfaces gain the choice table, dialog and picker components from
  clio-schemas 0.9.0, and a visual viewer reports what it shows as it changes.
- Plugins: `plugin-asset://` images show in chat Markdown, the workbench follows a
  plugin updated in place, a plugin the agent wrote is trusted when it is first
  used, and the private marketplace can be published to GitHub from the backup
  dialog. The GitHub sign-in says it writes only to repositories you choose.
- Send a running script to the background and keep working.
- The session plan is read-only, says where it came from and opens in a tab.
- `/runs` lands in the shell when the service is unreachable and offers Retry.
- Machines and sites live in the left pocket in the Menu layout, and Add compute
  opens relay's Compute page.
- A failed default-agents install says why in the backend's words, with Retry.

### Changed

- Every two-answer question is one binary ask. A one-option choice answers in one
  click, a relay ask shows its detail and evidence once, beside the answers, and
  every relay ask takes a comment. A Decline is its own outcome on rows, results
  and job cards.
- The composer keeps session controls on the left and the model and thinking level
  on the right; the mode sits with the other behavior icons.
- PDF pages are drawn in the pdf.js renderer worker.
- The vendored A2UI catalog and generated types follow clio-schemas 0.9.0;
  `approval.respond` goes to the agent.

### Fixed

- Escape never answers a decision card, and a yes/no approval is never answered
  without a person's choice.
- An update relaunch keeps relays open.
- Relay sign-in opens its dialog after the first Connect and shows its sign-in page.
- A Tabs pick survives server re-renders; CheckBox is CLIO's own checkbox with a
  real hit target; a ChoicePicker's failed checks show as a field error.
- An MCP App tab the person closed stays closed, and a view call's 202 is followed
  instead of holding a connection.
- The workbench split's grip stays clear of the canvas, and drags cross App views.
- The draft keeps the composer's mode, effort and model across a layout remount.
- A send whose reply could not be read is no longer called refused.
- Testing a private host in Compute's Add endpoint dialog shows its network ask
  inside the dialog, so it can be approved and the test finishes.

### Security

- Desktop attaches only to a CLIO it can confirm is the user's own. A
  `clio-agent serve --reload` without a credential record is no longer attached.
- Requests, and the token, go only to the connection's origin.
- Program and script files get no system application; Reveal in folder still
  works.
- Adapters listen on loopback and require a bearer token and a loopback Host.
- SSH session tunnels stay with the desktop's own user: a Unix socket on Linux and
  macOS, a loopback port on Windows.
- A Mermaid diagram puts only its sanitized drawing in the page.
- An A2UI `regex` check no longer runs a pattern that can backtrack without bound
  (a repeated group holding a `+`/`*` or an alternation, a backreference, more than
  three unbounded quantifiers) or a pattern or value over 256 characters: the check
  fails instead. Checks run when a component mounts, so one such pattern from a
  surface blocked the page, and blocked it again whenever the conversation was
  reopened.

## [0.14.0] - 2026-11-19

### Added

- A conversation a Python script started with `run_flow` (its own work is a flow)
  shows each run of the flow under the message that started it: the same card a
  `run_flow` call shows, with the railroad, its steps and the result.
- Desktop counts itself among the clients of a CLIO server it attaches to, so a
  server a Python script started keeps running after the script ends while Desktop
  uses it, and stops when Desktop quits.

## [0.13.0] - 2026-11-13

The interface for CLIO 0.9.7: it finishes the design introduced in 0.12.0 and is
available in Spanish, Japanese and Greek.

### Added

- The interface, the Desktop menus and tray, Desktop errors and the update reason are
  available in Spanish, Japanese and Greek as well as English; choose the language in
  Settings > Appearance > Language or follow the system. The translations are
  machine-made and marked as such until reviewed (#1232, #1237, #1241, #1242, #1243, #1244)
- A guided tour starts on first launch and can be replayed from Settings > General
  (#1155, #1162, #1168, #1214)
- Settings > Web search orders CLIO's built-in web and literature sources, turns each
  on or off and holds their keys; the SearXNG screens are removed (#1234)
- Settings > Models offers a selectable fast model, which helpers use unless given
  their own, and a Delegation section for the accounts that may run delegated work
  (#1226)
- A script's tool row shows what the script ran, the images it viewed and whether the
  model saw them, with Show the task in Work and Open in tab for its printed output
  (#1229)
- A reply that failed after partial output offers Retry (#1180)
- Workspace rows open their menu on right-click, and workspace settings live in
  Settings > Folders (#1205)

### Changed

- An MCP server's tools use the same rows as built-in tools, with permissions, and
  every tool opens its details. The agent view shows the agent's packages and prompt,
  and its subagents and skills open on their own pages (#1227, #1228)
- The conversation rail docks beside the transcript while the side pocket is closed,
  and rail rows show New activity for conversations that aren't open (#1203, #1209)
- Switching conversations keeps the window and the rail in place instead of redrawing
  them (#1190, #1199)
- The lineage graph is laid out with ELK, with fewer crossing lines, and supports zoom,
  pan and drag; code is coloured and wraps by default (#1207, #1215, #1220)
- A PDF cited by the agent opens on the cited page; paging, zoom and resizing keep
  your place (#1179, #1201)
- A comment marked on an older version of a file says so and offers to mark it again
  on the current one; comment threads list even when one version is unreadable
  (#1204, #1212, #1224)
- Interface size scales every piece of text, and type sizes follow the design's scale
  (#1206, #1211, #1217)
- Attaching a folder offers in place or a full copy, with no size limit, and attached
  folders keep their names whole (#1156, #1164, #1170, #1172)
- Settings polish: search index, panes, packages, the model picker and phone widths
  (#1174, #1176, #1182, #1187, #1210, #1213, #1218, #1221, #1222, #1225)

### Fixed

- A draft moved to another workspace keeps its model, agent and text, and on Linux the
  close prompt no longer refers to Windows' hidden icons (#1223)
- Deleting a conversation or workspace that still has running work says why it can't
  be deleted yet, instead of "409 Conflict" (#1216)
- Focus returns to the search question after choosing its model, and Ctrl K Esc steps
  back from a typed prefix (#1188, #1231)
- On Windows hosts that use the sandbox users, a Desktop upgrade or repair no longer
  spends 7 to 9 s granting them access to the new runtime (#1230)
- Transcript, viewer and decision-card fixes from the post-release review (#1185,
  #1191, #1193, #1194, #1196, #1198, #1202, #1208, #1219)

### Known issues

- In Greek and Japanese, some labels are cut off at desktop width: the CLIO menu,
  Infrastructure map nodes, some Settings rows and the shortcut sheet
- Settings > Runtime and history is still in English in Greek and Japanese
- Bell request rows can show a raw "destructive tool call:" title

## [0.12.2] - 2026-11-12

Fixes from the 0.9.6 on-screen runs on Windows, macOS and Linux.

### Changed

- Every browser page a conversation has gets its own workbench tab, including
  pages opened by the agent, a link or another window; closing a tab leaves the
  page open in the Browser list (#1145)
- Browser tabs show the page's favicon, shorten their names before collapsing to
  an icon, and share one tooltip (#1148)
- When a local service fails to start, its row and the connect attempt say
  "Can't connect" with the service's own message and fix, instead of showing
  Limited (#1150, #1153)
- A lite Desktop's first run shows its download and package preparation under
  Preparing, with progress, instead of under Starting (#1154)
- Source lists show the official Globus and NDP wordmarks (#1161, #1167)
- Remote sources show each file's real name when it isn't a valid local path,
  and browsing says when items were skipped (#1166)

### Fixed

- Linking a source from a new conversation no longer creates a second
  conversation; the new conversation owns the source work (#1169)
- macOS: typed identifiers such as `root` are no longer capitalized or
  autocorrected, and Google Drive "My Drive" links are accepted (#1160)
- macOS: smart dashes and quotes no longer turn `--version` into a dash; an
  unavailable source action clears, and the indexing count moves smoothly (#1163)
- macOS and Linux: quitting, or accepting Move to Applications, stops the
  managed-package installer instead of leaving a second install running (#1158)
- Desktop never runs an older `clio-agent` found on PATH; it prefers the managed
  install and version-checks anything on PATH (#1151)
- A lite Desktop runs its installer on its own agent store, so the first boot
  doesn't repeat the store migrations (#1152)
- A task waiting for permission or for you stays visible instead of folding into
  "Ran 1 task" (#1149)

## [0.12.1] - 2026-11-11

Fixes for the 0.12.0 interface.

### Changed

- Each press of Terminal or Browser in the workbench icon strip opens a new
  terminal or browser page, replacing the old "+" button; right-click either icon
  for the list of open ones. Browser tabs share one frame row, and typing an
  address in a New page tab opens it in that tab (#1138, #1140, #1142)
- Comments on a browser page show as pins on the page and come back after a
  reload or navigating back, and follow the page when its layout shifts; a
  comment whose mark is gone says so (#1139, #1141)

### Fixed

- The Browser is person-first again: a new conversation's Browser tab has a New
  page row and an address field, so you can open a page, search or sign in, and
  then ask the agent to use that page (#1137)
- Opening or switching workbench tabs no longer resizes the right pocket; only
  dragging its edge or resizing the window changes its width (#1136)
- The desktop app no longer shows doubled native scrollbars (#1134)
- Styles the desktop app's content security policy blocked apply again, and the
  workbench no longer overflows by one pixel (#1135)

## [0.12.0] - 2026-11-11

The stable release of the 0.12.0 interface. Everything in 0.12.0-beta.1 below is
included, plus these changes since the beta.

### Changed

- Everything between two updates in a conversation folds into one row, so session
  facts, short thoughts and lone tool calls no longer sit loose above the answer
- Office files (.docx, .xlsx, .pptx) open straight into their rendered preview,
  with Export to PDF next to Download
- The ask to turn on notifications lives in the bell instead of a toast over the
  transcript

### Fixed

- Windows Desktop: the agent receives plain paths instead of `\\?\` paths, which
  had made the backend hang and then crash after start
- Windows Desktop: the first launch from the Start menu no longer repeats the
  package check that the installer already ran
- A beta lite Desktop installs its own beta agent instead of the latest stable one
- Linux: the lite AppImage installs and finds its agent
## [0.12.0-beta.1] - 2026-11-11

### Added

- Notebook is the default look in light and dark; the earlier themes remain as Classic
  light and Classic dark in Settings > Appearance
- A conversation rail shows context and account usage, goals, questions, todos, running
  work and what the conversation produced; Customize arranges its sections
- Notifications list each pending request with Allow and Deny in place, runs that ended
  while you were away with Retry, and Mark all read
- Desktop notifications open their conversation when clicked and are on by default; on
  macOS they use the system notification settings and show a Dock badge
- Runs and Infrastructure open from the CLIO menu, covering hosts, services, models,
  storage, tools and activity
- Move a conversation to another workspace when the agent supports it, and export a
  conversation as HTML or as a ZIP of its artifacts
- Ctrl+S puts the composer draft aside; Up in an empty composer brings it back
- Reference an object inside an HDF5 file with `@file.h5::/path`, and open Jupyter
  notebooks as cells with their outputs
- When an agent drafts alternatives, each try opens as a tab and a card picks or refines
  one
- GitHub Copilot and Inception Mercury model providers; diffusion answers are drawn as
  they form
- Attention heat paints by line, word or token, and you can choose the model SPOTTER
  runs on
- When the OS sandbox is off, a banner asks you to acknowledge starting without
  protection; a blocked write names its folder and offers to allow it

### Changed

- The left bar, top bar, transcript, composer, permission and question cards, menus,
  dialogs and toasts are rebuilt on one shared design across Web and Desktop
- The workbench opens Files, Sources, Artifacts, Activity, Agent, Terminal and Browser
  as tabs; viewers switch between Render, Source and Lineage, and Activity leads with
  the timeline of work across subagents again
- Settings opens as a window grouped into App, Workspace and Agent, and its sections
  share one row and detail layout
- The app loads about a quarter of its previous JavaScript at startup; long conversations
  open at the newest messages, and streaming replies and idle pages cost less
- Cut-off text can be read in full on hover or keyboard focus, holding Ctrl or Cmd shows
  each control's keys, and dialogs, pickers and tabs keep keyboard focus
- Provider installs keep running when you switch views, and a completed sign-in waits
  until the agent reports the provider ready
- Skills, plugins, marketplaces and agents list as single-line rows; saved agents and
  plugins lead the private marketplace
- Failed sends and uploads explain what happened and offer Retry; a message sent while
  offline waits and goes out once the connection returns
- The macOS app is signed with a Developer ID and notarized, requires macOS 15 or later,
  and has a native menu bar and Mac shortcuts
- On macOS, closing the window keeps CLIO running in the Dock without asking; Quit asks
  only while a conversation is still running
- The Windows setup no longer embeds the runtime: it unpacks the runtime archive while
  `install.ps1` downloads it, with four parallel tar writers, and checks its hash before
  activating it. The setup shrinks from about 780 MB to 43 MB, and a cold desktop
  install with CLIO measured under a minute, download included
- Tool, thought and update rows (Memory, Session facts) share one activity-row layout:
  name, then input, then outcome. On a narrow window the name keeps its place and
  outcome words stay whole; count recaps read "1 file matches"
- Viewer rows say what they view (View PDF, View image); an inline PDF or image opens
  in one frame with a one-row header, and a PDF fits the width
- Memory and Session facts updates render as formatted text, and every stopped call
  shows the same "Stopped" outcome

### Fixed

- Enter selects the highlighted model in the model picker
- The macOS keychain prompt no longer returns after each Allow
- macOS startup no longer flashes white or flickers before the startup screen
- Signing in through the browser no longer fails when the browser is slow to send its
  request
- Long conversations no longer open blank or lose their newest turns after older
  messages load
- "Update ready" no longer appears for a failed update check, and update checks wait
  for GitHub's rate limit to reset
- Settings sections and the new conversation screen recover after the agent restarts
- A flow that ended before its first checkpoint shows as ended, and a parallel group says
  how many of its calls run at once
- Tokens left in browser storage by releases from May to August 2026 are removed on start
- Jump to latest lands in one tap and keeps following a streaming reply
- Reads that failed while the agent was unreachable are fetched again once it is back,
  and the app shows Connecting, not Offline, before a stream's first attempt fails
- An inline `view_pdf` preview lands on the cited page
- Rail task rows show the task title and open the subagent instead of an empty flow
  panel
- Activity run counts match the rows they open
- An interrupted tool call no longer shows a raw null result
- Two- and three-digit list markers show whole

### Removed

- The conversation Gantt view, the bottom status strip and the starter prompts on a new
  conversation
- Legacy terminal UI binaries and container image from releases

## [0.11.3] - 2026-10-28

### Changed

- A study's Views update live as entries arrive
- Large workspaces open faster
- Windows setup shows its progress until it finishes

### Fixed

- Reopening a child conversation works again

### Removed

- Plugin views, and Views outside a study

## [0.11.3-beta.11] - 2026-10-21

### Changed

- Inspect and control shared background tasks, retain interrupted assignments and
  navigate to their results or child conversations.
- Keep Session and Work in separate rails. Arrange their sections in Customize,
  inspect context contributors inline and open or download artifacts from compact rows.
- Use shared date and time controls for schedules and generated forms. Keep
  existing content available during background refreshes and show request state
  for charts, maps, tables and model discovery.
- Add details to questionnaire choices, navigate bundled questions and keep drafts
  across view changes. Show file formats, real upload progress and conversion state
  in compact attachment rows.
- Group adjacent citations under a Sources count with a clickable list available
  by hover, touch or keyboard. Align thinking rows with other recorded activity.
- Show tool purpose, requested files and readable results before technical details.
  Distinguish a skill's instructions from supporting reference files, and show
  its recorded description in previews and full document views.
- Browse NDP datasets as expandable entries with bounded descriptions and file
  lists. Reuse cached catalogs while refreshing and use the shared SSH selector.

### Fixed

- Keep reordering in Customize and preserve expanded section content when moving
  rows. Give file views one filename header and compact Versions/Lineage controls.
- Align collapsed navigation icons and keep hover previews temporary after ordinary
  navigation clicks. Only explicit pinning keeps navigation open.
- Give generated-form actions the shared primary, outlined and borderless button
  styles, with keyboard focus and disabled validation states.
- Let the welcome screen leave the layout when the first message arrives so the
  conversation can use the available height.
- Size authored charts to their available space, including composed charts and
  fullscreen views. Preserve native selection and brush interactions.
- Render saved map geometry in standalone HTML conversations, including local
  files and restricted browser origins.
- Keep source permissions readable, show one request at a time and hide redundant
  navigation for a single request. Preserve approved source access in previews.
- Retain native NDP stream checkpoints and saved captures, including reader state
  after a bounded response. Open captured data with the shared map and table views.
- Remove internal widget revision/state hover text and keep recorded failures
  attached to the invocation that produced them.

## [0.11.3-beta.10] - 2026-10-18

### Added

- Browse NDP datasets and existing remote endpoints, sign in privately, search
  publishers, review operations and retain bounded stream captures in Sources.
- Run generated HTML/WebGL and theme-aware SVG previews with adaptive height.
  Render diagrams with bundled Pele, export them and open declared folders in Files.
- Review one permission or question at a time, retain drafts when switching views,
  and submit required question bundles together.
- Configure subagent concurrency, agent parallelism and nesting depth, including
  unlimited values. Filter models by context size and display MAG token limits.
- Select native or container service installation independently, including AMD
  llama.cpp options, and install the runtime before choosing a model.
- Turn large configurable pastes into attached Sources and render inline math.

- Connect Obsidian vaults as knowledge sources with a dedicated graph/files tab,
  shared note selection, search, links/backlinks, and a reader. Attach captured
  note revisions to chat, reopen knowledge from Sources, and see read/edit access
  separately from optional official Headless Sync status and controls.

### Fixed

- Preserve workspace folder grants, edit paths directly and show additional folders
  in Files. Approved external access refreshes the workspace and active tools.
- Show model waiting, reasoning and goal judging activity, retain the selected
  provider/model label and open large model catalogs progressively from cache.
- Coordinate Desktop and runtime updates through one verified product update.
- Confirm SSH host removal, preserve immutable artifact navigation and keep diagram
  captures stable across unchanged transcript updates.

- Saving a long access token (for example a JWT personal access token) no longer fails with
  "Secure credential storage is unavailable" on Windows. Secrets over the Credential
  Manager size limit are split across several entries and reassembled when read.
- Windows installation explicitly requests backend protected execution setup,
  allowing a visible one-time administrator approval when the backend needs the
  legacy sandbox. Ordinary startup does not request account creation. Managed
  package progress uses explicit UTF-8 and unbuffered Python flags in isolation.
- Local deployment displays the startup stage, elapsed time and package output
  with expandable details. Package setup has its own bounded wait before service
  readiness; an unresponsive Desktop command surfaces a retryable error.
- Managed package stdout and stderr both reach the persisted boot log while the
  installer runs, including failures before the agent process can start.
- Windows runtime installation overlaps decompression with four bounded file
  writers and creates each directory once. Verified packs still stage before
  activation; failed extraction keeps the previous runtime. Invalid paths,
  links, duplicate files and mismatched file counts are rejected.
- Tool-scoped harness feedback, including saved large results, path suggestions
  and repeated-failure warnings, stays inside the recorded activity chain.
  Exact agent-visible text remains available without duplicating the notice
  in the response. Turn-wide context and compaction keep their own placement.
- Evidence links can reveal Full activity without repeatedly reapplying the
  same display mode and causing a render loop.
- Release summaries use the embedding product's changelog and release version,
  alongside separately versioned interface notes. CLIO installers no longer
  select an unrelated old UI release. Clear source labels, readable Markdown,
  and expandable older releases and technical notes make updates easier to scan.

## [0.11.3-beta.9] - 2026-10-08

### Fixed

- Stream bundled runtime preparation stages into the Windows installer details, retaining the saved failure report and a bounded error dialog.

## [0.11.3-beta.8] - 2026-10-08

### Fixed

- Recognize beta hotfix release tags and their Python/Desktop version spellings in update selection, while retaining stable channel and signed-manifest requirements.

## [0.11.3-beta.7] - 2026-10-07

- Publish the integrated beta UI from main with curated release notes. Release
  checks reject tags outside main's first-parent history and missing notes.
- Include the Globus and Google Drive logos in the web container build context.
  Their imports previously caused the container's production build to fail.

## [0.11.3-beta.6] — 2026-10-07

- Compact conversation activity keeps recorded reasoning, progress and tool results
  in order, with per-message usage and provider/model change markers.
- Context and outputs appear above ongoing work in optional, anchored showcases;
  the toolbar toggle supports None, Bottom, Top and Both, with reverse cycling.
- File previews share controls for downloading, opening, information and fullscreen.
  Word and PowerPoint keep their review PDFs attached to the editable output.
- Settings use consistent controls and the shared provider/model picker. Runtime
  preferences expose their actual scope, and reasoning-effort saves finish promptly.
- Composer contrast, transcript navigation, anchored dialogs and interface sizing
  improve readability from phones to large displays.
- Portable session reviews retain complete recorded activity and linked output files.

## [0.11.3-beta.5] — 2026-10-05

- Infrastructure views support runtime and monitoring lifecycle actions, connected
  sources and accounts, and attention evidence review for CLIO beta 3.
- PDF, Word, PowerPoint and spreadsheet artifacts retain editable sources and
  display saved PDF previews bound to the document version.
- Document editing exposes working copies, review and publication actions.
- The Desktop package installer uses the bundled Python 3.13 interpreter.
- Align browser and Desktop navigation tests with their actual opening behavior.

## [0.11.3-beta.4] — 2026-10-03

- Emit custom SVG logos and wordmarks with `.svg` filenames in production builds,
  so static servers and native webviews serve them as images and display them.

## [0.11.3-beta.3] — 2026-10-03

- Add an explicit **Enable beta updates** setting with an instability warning.
  Stable installations remain on stable releases; opted-in users and existing
  beta installations receive published beta releases. An explicit opt-out wins.
- Compare numbered beta versions correctly across Python, GitHub, and Desktop.
  Ignore draft releases and discard checks completed after a channel change.
- Keep native signature verification and prohibit version downgrades for beta updates.
- Preserve typed input when an unchanged legacy interactive form rerenders.

## [0.11.3-beta.2] — 2026-10-03

### Added

- Interactive chart, map, mesh, raster, and image views with linked selections,
  region capture, filters, exports, artifact previews, and component guidance.
- Custom brand icons and wordmarks across the workspace and desktop shell.
- Workspace tool preparation while the temporary new-conversation composer is open.

### Fixed

- New-conversation entry and Settings navigation no longer create saved sessions.
  The first send creates the session; failed sends reuse it while the draft remains
  open. Temporary draft text is discarded on departure, and saved-session drafts
  are isolated between agent endpoints.
- Desktop SSH transport attachment and explicit reconnect, update, replace, and
  new-instance choices for existing remote agents.
- Local and remote runtime paths follow the CLIO namespace contract, with
  persistence retained across app replacement.
- Chart and map selection, transcript scrolling, tool output, and partial surface
  recovery retain their state and provenance through interactive updates.

## [0.11.3-beta.1] — 2026-10-02

Beta of the agent-loop rebuild UI, paired with clio-agent 0.9.5-beta.1.

### Added

- Everything CLIO adds to the agent's context is shown in the conversation as
  an injection, marked with a syringe icon and expandable to the exact text the
  agent received: reminders, notes on a tool call, hook effects and summaries.
- Compaction is visible: a "Summarizing context" row (Automatic or Requested)
  appears while it runs and becomes a "Summarization" injection with a
  three-line preview and Show more. A failure, or a "still near the limit"
  notice, is shown in place. Reloading the page shows the same as live.
- Drafts: when the agent drafts several answers, each try gets a tab. You can
  watch them stream, pick one, or ask for a refinement; superseded, cancelled
  and expired drafts are marked.
- A badge shows when a session runs in History mode.

### Changed

- Codex is reached one way only: directly with your Codex account. The model
  picker lists Codex's models as one plain list with no SDK / Direct choice,
  the composer's model button reads "Codex / Luna", and Log out sits in the
  provider's own action row.
- The web build's version status shows the web build's own version.
- The context panel's compact action uses the same compaction as the agent.

### Fixed

- An agent-built view awaiting a response no longer appears twice.

## [0.11.2.25] — 2026-09-30

### Changed

- Agent-built views take less room in the conversation. Tables open on 10 rows
  per page with one line per row (the full value is in the tooltip), a chart and
  a map side by side share the row equally, and their toolbar buttons shrink to
  icons when space is tight so titles stay readable.
- Maps are taller and no longer list every location beside them; the list opens
  from the map's List button, and a selection shows as a count on the map.
- A turn's Activity folds away as soon as the answer starts, like a finished
  thinking step; earlier turns open folded. Open it again any time.

### Added

- Open any agent-built view full screen from the expand button on its card.

### Fixed

- A map opened full screen could show no points.
- Scrolling up in a conversation no longer jumps back to the bottom a moment
  later, whether the agent is still working or the turn has ended.

## [0.11.2.24] — 2026-09-30

### Added

- Agent-built views can chart anything. Charts are drawn with a single
  Altair / Vega-Lite layer: the agent picks a preset (trajectories, spectra,
  scatter, box plot, heatmap) or writes its own chart, instead of the old
  limited time series.
- Maps, tables and charts can show a whole dataset. The agent points them
  at a file in the workspace instead of copying values into the view, so
  nothing is cut short.
- Charts, maps and tables that show the same dataset are linked: select
  points in one and the others highlight the same rows.
- You can explore the data yourself: filter any chart, map or table column,
  zoom or brush a range on a chart (it reloads that range in full detail),
  drag a rectangle on a map, and page, sort and filter tables of any size
  (choose how many rows per page).
- Reference this: select a zone in a chart, map or table and add it to your
  message, then write your feedback. The agent gets exactly which data you
  selected and can look at it again.

### Changed

- The old time series chart is gone; charts use the new layer. A
  conversation that still contains one shows a short note asking the agent
  to redraw it.

### Fixed

- Connecting to a saved remote CLIO failed with "The CLIO-owned SSH target no
  longer exists" whenever this computer's local CLIO never created (or no
  longer has) that connection's target record -- after a reinstall, on a
  second computer, or from a different local CLIO. Every deploy now saves the
  SSH route alongside the connection, and reconnecting rebuilds the record
  from it instead of failing; a connection saved before this fix (no route)
  still fails, but with a plain, typed reason instead of that message
  (iowarp/clio-agent#1528).
- Deploying to a remote host that already runs a healthy CLIO under a
  different install root or version no longer stops it silently. The dialog
  now shows the version found running and asks "Connect to the running CLIO
  (vX)" or "Replace it" before doing either (iowarp/clio-agent#1528).
- Maps in agent-built views show the geography again in the desktop app.
  The desktop's security policy blocked the OpenStreetMap tiles, so only the
  markers appeared over a blank background; the tile server is now allowed.
  The web app was not affected. Showing a map sends the visible area to
  OpenStreetMap's tile servers.

## [0.11.2.23] — 2026-09-29

### Fixed

- Deploying CLIO to a remote computer no longer fails at the last step with
  "CLIO did not answer through the tunnel: Failed to fetch" when CLIO started
  fine. The desktop now checks the remote CLIO through the same connection
  path it uses to talk to it, instead of a browser request that the desktop
  window's security rules blocked (iowarp/clio-agent#1528).

## [0.11.2.22] — 2026-09-29

### Big screen zoom support (hotfix)

- Zoom the whole desktop window with Ctrl + mouse wheel, Ctrl + `+` / `-`,
  or Zoom in / Zoom out in the app menu (Cmd on macOS). Ctrl + `0` or Reset
  zoom returns to the default. Your zoom is remembered between launches.
- On a large screen with little Windows scaling, such as a 4K monitor at 100%,
  the app now starts at 125% or 150% so text is readable without zooming by
  hand. Moving the window to another monitor adjusts it until you pick a zoom
  yourself.
- After an update, a "What's new" window lists what changed since the version
  you had.

## [0.11.2.21] — 2026-09-27

## [0.11.2.20] — 2026-09-27

### Changed

- Settings > Models shows only the response settings the selected model
  accepts, as the service reports them per model (`accepted_parameters`):
  none for Claude Code and Codex, a few inline (an OpenRouter model shows
  exactly its route's parameters), and a local server's long list behind one
  disclosure grouped Sampling, Length and Advanced. Bounded settings are a
  slider with a number field; empty means the default, shown as the model's
  stated value or "Provider default". A saved value the new model does not use
  is kept and listed as not used by this model. Provider options (Azure,
  Vertex, Bedrock) sit in their own section, and the server address stays on
  Settings > Providers.

### Fixed

- Opening a conversation that was created elsewhere (another tab, the CLI, an
  agent's child session, or a connect that landed on a new conversation) no
  longer shows "This agent service did not return the requested session". The
  workspace kept its cached conversation list when the route moved to another
  conversation in the same workspace; a conversation missing from that list is
  now looked up with one fresh list read, and the page shows loading until
  that read answers.
- The Session details badge names the session's state. A failed session read
  "Up to date" in red, and a session waiting on permission read "Up to date"
  too; they now read "Failed" and "Permission needed". The idle live-region
  text is "No active work", and the dock never says "Up to date".
- A remote deploy that CLIO refuses to attach says why instead of "CLIO
  rejected the SSH transport attachment" (clio-agent#1478). The desktop offers
  the `clio.infrastructure.v2` bridge protocol, waits for CLIO's `attached`
  confirmation, and turns a refusal (sign-in not accepted, host no longer
  saved, not an SSH host, not this app's window) into a plain sentence. An
  older CLIO that refuses before the connection opens is named as giving no
  reason.
- A desktop that attaches to a CLIO already running on the conventional port
  now uses the bearer token that CLIO publishes in its credential record
  (`~/.clio/hosts/<host>/gact-servers/<port>.json`) instead of an empty one.
  Without a usable record the desktop asks that CLIO (`GET /v1/desktop/attach`,
  no token): if it enforces no token the app attaches as before, and a CLIO too
  old to have the check is attached as before too (the boot log says so). Only
  a CLIO that answers 401 gets the new `auth_unavailable` backend status, and
  the connection screen says up front that the app can't sign in to it rather
  than letting a remote deploy fail later.

## [0.11.2.19] — 2026-09-26

### Added

- The model picker is redesigned. Codex shows its SDK and Direct transports as
  two halves, and the half you pick is the one used. Each model lists
  capability tags from the service, with the source of each tag in its
  tooltip. The search field takes `key:value` tokens (`input:image`,
  `cap:tools`, `free`, `router`, `role:surrogate`, `task:...`) and shows how
  many models match. OpenRouter's free router is pinned first, and non-chat
  models appear as surrogates instead of being offered as chat models.
- Settings > Models is one card for the default model, with thinking levels
  only when the model reports them and response settings behind a disclosure.
  Settings > Providers lists model servers on this computer and self-hosted
  servers, checks an address live, and adds any OpenAI-compatible server.
  Cloud providers open the model picker.
- A sign-in panel for ChatGPT (Codex Direct) and ALCF, with browser, device
  code and paste methods. An ALCF provider that needs a new sign-in offers
  Sign in again.
- The connect page lists every known CLIO first (saved, local and reachable
  through Infrastructure), each with a live status; every known service can
  be renamed or forgotten. Desktop updates show progress through download,
  install, restart and reconnect.
- The SSH route editor lets every hop move, including the destination, adds a
  hop after the destination, and configures each hop in place. A hosts
  manager lists saved and imported hosts and deletes saved ones.
- `view_image` and `view_pdf` results show the file the agent looked at as a
  preview card.

### Fixed

- Deploying CLIO to a remote host works on Windows: the tunnel rides the one
  SSH login (no second password or Duo prompt), including through jump hosts
  and to compute nodes. The deploy dialog shows live stages with elapsed time,
  including checking for and stopping a CLIO already running on the remote.
  Cancel cleans up what the deploy started, and the dialog closes only after
  the remote CLIO answers. Only real SSH questions are shown as prompts.
- Testing a route hop goes through the hops before it with their keys, and a
  failure says why. Answering an SSH password prompt no longer saves and
  closes the host dialog.
- The transcript follows new text until you scroll away, then offers a
  Scroll to bottom button.
- External links open in the desktop app.
- PDFs open from the Files view on the desktop app; every surface uses one
  PDF preview. The Files view refreshes while it is open.
- The status bar shows one connection indicator, real token counts and cost,
  and a version check that settles. The indicator is correct on every page,
  including Settings.
- A session's picked model is sent with the message; no global apply is
  needed before the first message.
- Providers that share a wire kind (OpenRouter, vLLM, Gemini and others) are
  no longer mistaken for each other.
- The installer shows the real runtime install error and where its report is,
  stops old CLIO processes before replacing the runtime, and no longer stops
  itself during that sweep.
- Quitting the desktop app stops an idle clio-core daemon, and orphans are
  cleaned up at the next start.

### Changed

- One icon for each action across the interface.
- The connect page brand header is centered and its tagline links to the
  lab's site.

## [0.11.2.18] — 2026-09-24

### Fixed

- Interactive views render again. The app no longer rejects the service's
  catalog list when optional fields arrive empty, and a view created by a
  sub-agent no longer hangs on "Resolving the interactive catalog".
- Attached files upload in the desktop app. Attachments and a typed draft also
  survive the composer settling right after a conversation opens.
- The Files view lists dot folders such as `.clio`, refreshes when the agent
  writes a file, and says when a listing was cut short. Settings > Appearance
  has an optional switch to hide dot files.
- ALCF sign-in no longer shows a validation error, and an ALCF provider that
  needs a new sign-in says so instead of appearing ready with no models.
- The reasoning selector offers the levels each model actually supports (for
  example up to Max on Claude, Max and Ultra on Codex, low to high on
  gpt-oss). A level is sent only when you pick one, and it shows for models
  configured by alias such as `sonnet`.
- Each provider has one name everywhere, for example "ALCF Metis".
- The installer starts with no provider selected, requires a choice, keeps it
  when you go back, and applies it once instead of on every launch.
- SSH jump hosts reorder by drag or keyboard, and every step opens the same
  host dialog. Route edits save only the route and never change your own
  OpenSSH configuration.

## [0.11.2.17] — 2026-09-23

### Fixed

- Updating CLIO from the desktop no longer reports success for a service that
  cannot load. After installing the new version, the desktop now loads the
  updated service once, the same way it is launched, to check it; if that
  fails, the update is reported as failed with the error, instead of the app
  later showing "launcher exited early" when it reconnects. The update no
  longer opens console windows, and the check's output is saved to the startup
  log.

## [0.11.2.16] — 2026-09-23

### Fixed

- Restored desktop-release behavior that an integration merge had dropped: the
  transcript's jump link reaches pending permission and question cards again,
  an open interactive surface keeps its full resizable height in the pending
  tray, and technical-details disclosures use the standard collapsible control
  instead of a bare browser marker.

### Changed

- CLIO implements A2UI v0.9.1: the official message, capability, data-model and
  error schemas; the official Basic catalog plus blueprint-declared,
  pack-installed catalogs; catalog functions and checks; validated against the
  official conformance corpus in browser and desktop. Not supported: A2UI 1.0,
  inline catalogs, A2A transport, pack-shipped renderer code.
- Upgraded the A2UI library to `@a2ui/react` 0.11.x and `@a2ui/web_core` 0.11.x.
- Interactive surfaces now render through a catalog registry, including
  catalogs the server installs from an agent's pack, instead of a single
  fixed catalog.
- Catalog-declared functions (opening a URL or artifact, selecting data,
  focusing a workflow step) and checks now run client-side, and every
  surface is validated against its catalog before it renders.
- Every action taken on an interactive surface (button presses, form
  submissions, selections) is shown in the transcript as part of the action's
  lifecycle, from sent through delivered to the agent.
- A surface that fails validation now posts the error back to the agent as a
  structured `VALIDATION_FAILED` response instead of silently doing nothing.
- The desktop build now runs the full A2UI conformance corpus against the
  packaged bundle in CI, in addition to the browser test suite.

## [0.11.2.15] — 2026-09-22

### Changed

- Put the ordered SSH jump-host route directly on deployment and
  Infrastructure target pickers, with draggable steps, saved-profile choices,
  per-step configuration, and a visible add-jump action.

### Fixed

- Remove the misleading Password/Key mode selector: system OpenSSH now owns
  every interactive password, Duo, Kerberos, security-key, and rolling-code
  prompt while an optional key remains an explicit override.
- Add a real interactive **Test connection** action that exercises the same
  OpenSSH PTY and ProxyJump route used by deployment.

## [0.11.2.14] — 2026-09-22

### Added

- Add contextual CLIO-owned service targets, managed and external service
  lifecycles, durable progress/logs, configurable install roots, and recovery
  states to Infrastructure.
- Add reusable interactive system-OpenSSH transport with manual or imported
  profiles, keys, arbitrary ProxyJump chains, and native password/MFA prompts.

### Changed

- Render workspace files from media types, stream binary/PDF previews, and
  expose uploaded source working copies in the active workspace.

### Fixed

- Reuse SSH sessions across probes and operations, reconcile services after a
  dropped connection without redeploying, and avoid a second SSH login for a
  service running beside the connected remote CLIO.
- Close sibling composer menus when another behavior control opens, keep
  provider/model changes synchronized, and preserve remote structured file
  references.

## [0.11.2.13] — 2026-09-20

### Fixed

- Consolidate software status into one bottom status-bar control with direct
  CLIO, Desktop, and combined update actions; remove the duplicate sidebar
  version and protocol-oriented update detour.
- Restore provider visibility management to the picker footer, keep Refresh and
  Configure beside Close, and prevent health indicators from hiding providers.

## [0.11.2.12] — 2026-09-20

### Fixed

- Deploy CLIO Web Search 0.3.1 so remote services retain clean shutdown
  semantics and have a working general-search fallback on university and HPC
  networks where the previous engines are blocked.

## [0.11.2.11] — 2026-09-20

### Fixed

- Constrain the desktop workspace to the height remaining below the native
  title bar, keeping Settings and version controls visible while each route
  scrolls inside that space.

## [0.11.2.10] — 2026-09-20

This is the signed update target used to verify Desktop-only, CLIO-only, and
combined installed updates from the repaired v0.11.2.9 updater.

## [0.11.2.9] — 2026-09-20

### Fixed

- Force-reinstall managed CLIO updates, discard stale package metadata and
  bytecode left by older bundled runtimes, and verify the version Python
  actually imports before reporting a successful update.

## [0.11.2.8] — 2026-09-20

### Fixed

- Keep the sidebar header and footer at their intended height on short desktop
  windows so the Settings and version controls remain visible while the
  workspace list scrolls independently.

## [0.11.2.7] — 2026-09-20

This is the signed update target used to verify Desktop-only, CLIO-only, and
combined installed updates from the repaired v0.11.2.6 updater.

## [0.11.2.6] — 2026-09-20

### Fixed

- Update the managed CLIO runtime through the `bin/uv` executable that is
  actually shipped by every bundled desktop runtime, while retaining support
  for the legacy root-level layout.

## [0.11.2.5] — 2026-09-20

### Fixed

- Keep the compact version and update control visible by placing it beside
  Settings in the sidebar footer, including on shorter desktop windows.

## [0.11.2.4] — 2026-09-20

The desktop acceptance target paired with clio-agent v0.9.4.4. It is an
intentionally minimal follow-up release used to verify Desktop-only, CLIO-only,
and combined signed updates from v0.9.4.3 through the installed application.

## [0.11.2.3] — 2026-09-20

The desktop release paired with clio-agent v0.9.4.3.

### Added

- A compact version indicator beside Infrastructure and Settings opens two
  branded software rows for the desktop and connected CLIO agent, with their
  individual versions, release links, and independent or combined updates.

### Changed

- Desktop updates use the lightweight signed installer and preserve the
  managed CLIO runtime, allowing desktop-only, agent-only, and combined update
  acceptance paths to be tested independently.

### Fixed

- Bundled CLIO updates now modify and verify the exact writable runtime the
  desktop launches, then restart with a fresh endpoint and credentials.
- The update indicator shares the background updater result instead of
  blocking the version popover on another release-network request.

## [0.11.2.2] — 2026-09-20

The desktop release paired with clio-agent v0.9.4.2. It completes the live
remote-infrastructure path and the installer/runtime follow-up found during
release acceptance.

### Added

- Remote CLIO deployment from the connection menu, using a saved SSH profile
  or a manually entered host with password, key-file, pasted key, or SSH-agent
  authentication.
- A per-host install and runtime location for shared systems whose persistent
  storage is not the login home directory.
- A connected-services summary that shows what the active CLIO agent is using,
  where each service runs, and whether its connection is actually ready.
- CLIO Web Search deployment, status, logs, stop, reconnect, and alternate task
  backend port controls for local and SSH targets.

### Changed

- Infrastructure opens on Services and uses compact, collapsible service
  groups with target facts, progress, blockers, and responsive action menus.
- A same-host remote CLIO agent connects to remote Web Search through loopback;
  the desktop-facing address remains the reachable SSH-host address.
- Provider selection uses a smaller two-pane picker with independent scrolling,
  persistent visibility controls, and provider-owned logos and health details.
- Bundled Windows runtimes are installed from one compressed payload instead of
  thousands of installer file operations.

### Fixed

- Remote capability inspection no longer reports transient empty facts while
  the SSH probe is still running, and vLLM/Docker eligibility follows observed
  target facts rather than host names.
- Web Search no longer reports "Connected" from unrelated global
  configuration; readiness is tied to the selected deployment and active
  agent.
- The embedded terminal is available from the canvas menu whenever the desktop
  host can actually open it.
- Desktop shutdown preserves independent backends while reaping the owned
  process tree, terminal children, tunnels, and managed service processes.

## [0.11.2.1] — 2026-09-19

The desktop release paired with clio-agent v0.9.4.1. It closes the bug list
from the first round of desktop testing: quitting, window chrome, branding,
the interactive surface, tooling detail, versions and updates, a terminal,
and the Windows installer.

### Added

- A terminal as a workbench tab, running a real shell in the workspace
  directory. It survives switching tabs, reports when the shell exits, and is
  shut down with everything else the app owns when you quit. "Open in system
  terminal" is still there as the secondary action.
- A Versions panel in Settings showing the desktop app, the web UI, the agent
  and the installed blueprint pin, with a button to check for app updates and
  another to check for blueprint updates.
- Background update checks at startup and every six hours, with a notification
  offering to restart into the new version once it has downloaded.
- An Infrastructure page in the Windows installer for choosing what to set up
  alongside the app: CLIO Search on by default, a local model runtime off by
  default, and the bundled tool kit. The page is skipped for silent and update
  installs.
- Official logos for the providers the model picker offers, with a neutral
  fallback for anything unrecognized.
- A "Set up protected execution" action on the Agent page, so the Windows
  sandbox can be provisioned from the app instead of being described as
  optional. The row reports what is actually verified rather than assuming.
- Tool detail showing a tool's description and its typed inputs and outputs,
  with built-in tools grouped by the server that provides them and each
  extension group carrying one badge for where it came from.

### Changed

- One window bar across the whole app: app menu, brand, workspace and session
  context, connection health with the endpoint and backend version, and the
  window controls. The operating system menu bar is now macOS-only, where the
  platform expects it.
- An interactive question is drawn as a single panel instead of nested boxes.
  Dragging it taller and opening it full window still work, and the transcript
  links down to it so a waiting question cannot be missed.
- Product and protocol names are consistent across the app, and the technical
  rows that used to sit open are collapsed under their own headings.

### Fixed

- Closing the window asks what you want instead of quitting silently. Escape,
  the X and the backdrop dismiss the prompt, "Keep running" leaves the app in
  the tray with the backend and your work intact, and "Quit" tears down
  everything the app owns exactly once, from the tray, the menu and macOS Quit
  alike.
- Quitting no longer raises a spurious error notification on the way out.
- The brand title and icon survive a page reload instead of reverting.
- The Windows installer removed application data using a fixed identifier, so a
  differently branded build cleaned up the wrong folder.
- Update failures are reported with the reason the updater actually gave rather
  than a generic message, and a download in progress is shown as progress.

## [0.11.1.2] — 2026-09-17

### Fixed

- Hide the managed backend process tree on Windows while preserving its persisted boot log.
- Run managed desktop backends from a stable app-data workspace instead of inheriting the launcher's current directory.
- Keep desktop workspaces, sessions, and installed blueprints in the app's own durable user-state directory instead of mixing them with CLI and test profiles.

## [0.11.1.1] — 2026-09-16

### Fixed

- Bundled desktop startup keeps the 30-second readiness contract. CLIO's
  release packaging now prepares Python bytecode before installation so users
  do not pay that one-time runtime cost when opening the app.

## [0.11.1] — 2026-09-16

### Fixed

- Bundled desktop builds now show an explicit automatic-start screen while the
  private CLIO service selects its ephemeral port and becomes ready. The app no
  longer asks users for a connection address during this managed startup.

### Changed

- The native WebView gate can exercise the packaged managed-service path with
  no fixed backend URL, verifies the private endpoint and bearer-token handoff,
  and captures supervisor state and boot logs on failure.

## [0.11.0] — 2026-09-13

The React workspace release paired with clio-agent v0.9.2. It replaces the old
single-purpose web shell with the same session, tool, resource, artifact,
interaction, and observability model across the browser and desktop host.

### Added

- A complete workspace shell for projects and sessions, with streamed turns,
  reviewable file changes, plan approval and execution, attachments, durable
  artifacts, resource readers, workspace memory, and child-agent navigation.
- Native MCP 2026-07-28 interactions, including elicitation, multi-round tool
  input, durable task progress, cancellation, prompts, and embedded MCP Apps.
- A2UI 0.9.1 surfaces with trusted components, form actions, agent-submit
  actions, narrow-layout support, and persisted reload behavior.
- Session evidence views for files, changes, artifacts, plans, sources,
  workflows, child agents, timelines, hierarchical Gantt execution, and
  provenance graphs.
- Desktop-managed provider and service deployment for local and remote hosts,
  secure credentials, live provider discovery, and vLLM reasoning parsers.

### Changed

- Tool rows render the server-declared presentation contract. Arguments and
  results are visually distinct, long output is bounded with explicit expansion,
  resource and memory results use semantic layouts, and technical payloads stay
  behind the information control.
- Child work uses causal Spawn, Observe, Message, Wait, and Collect rows with
  stable task identity, readable status, and direct navigation to child sessions.
- Files and artifacts open in durable side-panel tabs rather than replacing the
  current session. Artifact lists are compact, independently scrollable, and do
  not pre-render every document.
- Provider refresh results are grouped by provider and keep tool availability
  distinct from live service health.

### Fixed

- Reloaded sessions retain compaction checkpoints, child activity, rich tool
  results, and the final answer without reconstructing contradictory client state.
- Resource conversion, search, structure, and read operations identify their
  input and outcome instead of dumping unlabeled transport text.
- Workspace-memory results use internal navigation and bounded, individually
  expandable matches instead of forcing a full-page reload.
- The compaction activity row identifies the checkpoint and exposes its summary
  preview without presenting it as transcript deletion.

## [0.9.7] — 2026-07-13

The desktop-sidecar restoration release. Pairs with clio-agent v0.7.0.

### Fixed

- **Desktop sidecar launcher found on real installs** (#309): tauri-bundler
  strips the target-triple suffix when packaging `externalBin`, but the
  supervisor looked only for the suffixed dev name next to the executable —
  every installed bundle failed at boot with "sidecar launcher missing".
  The lookup now probes the installed (stripped) name first; ARM triples
  added; unit tests cover both layouts.

### Changed

- **Generic self-describing bundled runtime** (#311): a bundled backend is a
  `gact-runtime/` dir shipping a `runtime.json` manifest
  (`{"schema":1,"exec":[...],"env":{}}`) that the launcher execs with zero
  brand knowledge; `GACT_BUNDLED_RUNTIME_DIR` unified with the supervisor
  (the env-name drift had silently killed resource-dir discovery). A
  present-but-broken manifest is a hard typed error, never a fallthrough.

### Removed

- `build-clio-runtime.{sh,ps1,mjs}` — the embedding brand builds its own
  runtime (moved to iowarp/clio-agent `install/build-gact-runtime.*`);
  apps.yml exercises the generic packing with a stub runtime.

## [0.9.6] — 2026-07-13

> Retroactive entry: v0.9.6 was tagged without a CHANGELOG heading, so its
> changelog-gated neutral release never published (assets shipped via the
> clio-agent release pipeline instead). Recorded for the tag history.

### Changed

- Thinking-level control surface (#307): typed `thinking_level` plumbed
  through the web provider settings at contract parity with clio-agent
  v0.6.x (`off|low|medium|high`, effective-value reporting).
- Blocked-turn `workflow_state` carried as typed part metadata rather than
  `output_summary` prose in the web visual fixtures (#307).

## [0.9.5] — 2026-07-09

The parity-and-convergence release. Closes the two protocol-convergence
epics — #233 (the TUI renders at parity with the web client off the same
wire) and #232 (spec follows reality; conformance makes drift
CI-impossible) — validated end-to-end against the live CLIO backend
running EarthScope.

### Changed

- **TUI renders the server's clean stream verbatim.** The orchestration
  "placeholder" chrome the client used to synthesize is stripped at web
  parity, so a delegation turn renders the same nested
  `main → expert → tool → returns` grammar the web client shows, with no
  client-side scaffolding (#233, #300).

### Removed

- **Client-side `workflow_state` part fabricator deleted.** clio never
  emits `workflow_state` at message level (it rides real `expert_handoff`
  parts), so the synthetic evidence part the TUI fabricated was pure
  client invention — now gone. `reasoning_log` promotion is retained (the
  server _does_ emit it message-level with no backing part for
  reasoning-capable models) (#233, #301).

### Contract

- **`GET /messages` pagination is now a normative contract.** `limit`
  absent → full ledger; `limit<=0` or non-numeric → 422; unknown `before`
  → 404; `before` resolves against the unfiltered ledger before system
  rows are dropped and the limit applied; `next_cursor` is the
  oldest-of-page id on truncation. `parent_session_id` session filtering
  is honored. Codified in SPEC §6.3, implemented in the emulator, and
  asserted against clio by conformance (`Drift_MessagePagination`,
  `Drift_ParentSessionFilter`) (#232, #298, #302).

### Notes

- The two residual #232 boxes are **owner decisions**, each tracked in its
  own issue: Go wire-type ownership / codegen (#254 — a decision-ready
  design + spike is posted there) and the single server-side dedup owner
  (clio #832). Neither is client work.

## [0.9.4] — 2026-07-07

The lab-demo release. Pairs with the current CLIO backend and the GACT
protocol as it stands after the P0 hardening wave and the protocol-
convergence work that followed the 0.2 line.

### Added

- Config-aware CLI backend resolution: `resolveCLIBackend` reads
  `config.json` and surfaces a structured `reason` (e.g.
  `config_load_error`) instead of failing silently (#230).

### Changed

- SSE parsing brought to WHATWG conformance — leading-space stripping
  and multi-line `data:` accumulation handled per spec, replacing the
  ad-hoc line parser (#252).

### Notes

- **Gap 0.2.2 – 0.9.3 is not retro-documented.** The project versioned
  ahead of this changelog across the P0 wave and protocol convergence;
  those intermediate releases were not captured here at the time. For
  the per-tag detail, see the GitHub releases. This entry revives the
  changelog at the current tag (`v0.9.4`) rather than fabricating the
  intervening history.

## [0.2.1] — 2026-04-27

The "lab-ready" release. Pairs with clio-agent v0.3.1 — every advertised
capability is verified end-to-end through the TUI against the live CLIO.

### Added

- `/mcp`, `/tools`, `/catalog`, `/skills`, `/agents-list` registered as
  builtin slash-commands in the palette so the user can discover them
  without remembering the magic string. Each routes to its
  `catalogBrowser` modal as before.
- `SCREENSHOTS.md` index (now `screenshots/README.md`) — every PNG under `screenshots/` paired with
  the capability it proves and the tape that produced it.
- `docs/screenshots/clio_diff.png` — real CLIO diff path rendered inline.
- `docs/screenshots/clio_mcp_servers.png` — bundled + third-party MCP servers
  visible in the `/mcp` modal.

### Notes

- Test golden `TestView_PaletteOpen.golden` regenerated to include
  the new builtin commands.

## [0.2.0] — 2026-04-25

### Added

- GACT contract bumped to **v0.2** (`contractVersion = "0.2"` and
  `binaryVersion = "0.2.0"` in `tui/main.go`).
- `/doctor` modal grew a **Capabilities** scorecard tab next to the
  existing Health view. Shows v0.1 core / useful / v0.2 / vendor-
  specific buckets with green/red dots per capability flag from
  `/v1/capabilities`.
- LM-config modal exposes **Temperature** and **Max tokens** as
  editable rows alongside provider/model/key. Numeric input is
  filtered character-by-character so typos don't poison strconv.
  Plumbed through PUT `/v1/providers/lm` via `LMProviderRequest`'s
  new `Temperature` + `MaxTokens` fields.
- `LMProviderInfo` GET response now carries `temperature` +
  `max_tokens` so the modal can pre-fill with the active config.
- Live cost-meter — `message.completed` SSE events feed
  `applyCostUpdated` so the footer's `$X.XXXX` chip catches up
  per-turn without a full session reload.

### Changed

- `applyPartCompleted` reads `final_text` from the
  `message.part.completed` payload and replaces the buffered
  streamed text with the parsed clean answer once the part is done.
  Closes the ChatAdapter `[[ ## answer ## ]]` marker noise that was
  bleeding into visible text Parts.
- `applyCostUpdated` accepts both event shapes:
  - `cost.updated` events (session_id inside the inner payload) —
    treated as running totals.
  - `message.completed` events (session_id at the envelope level,
    payload only carries `cost_usd` + `tokens`) — treated as per-
    turn deltas added to the running total.

### Fixed

- Workspaces no longer hard-required by `Ctrl+N` against backends
  that advertise `capabilities.workspaces=false` (CLIO defaults the
  empty workspace_id to `ws_default` server-side).
- 5-tab navigation in lm_config modal (preset → model → key → temp
  → max_tokens → save) — was 3-tab before the new fields landed,
  so old tape automation broke.

## [0.1.0] — 2026-04-15

Initial GACT v0.1 release.

- Bubbletea/v2 + lipgloss/v2 TUI with sidebar (sessions + context),
  conversation pane, input pane, modal-based settings/help/palette/
  doctor/metrics/lm-config.
- v0.1 core: workspaces, sessions, subagents, mcp, files, diffs,
  permissions, providers, commands, metrics.
- v0.1 useful: session_branching, session_export, search_messages,
  cost_tracking, thinking_blocks, session_tasks.
- Five included adapter binaries plus the in-house emulator.
