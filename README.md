# Git graph

A Git graph in the DSH right sidebar. It shows every local and remote branch,
the commit graph, and the working tree's uncommitted changes, so a session's
repository is readable without leaving the harness.

Behaviour and the 12-colour lane palette follow
[mhutchie/vscode-git-graph](https://github.com/mhutchie/vscode-git-graph) (MIT);
this implementation is original and built against the DSH Client Slot API.

## Screenshots

Rendered from the plugin's components with a sample repository. The plugin
follows the harness language, so there is no separate language switch. Click
any screenshot to open it full size.

<p align="center">
  <a href="docs/images/git-graph-en.png"><img src="docs/images/git-graph-en.png" width="45%" alt="Git graph in English"></a>
  <a href="docs/images/git-graph-ru.png"><img src="docs/images/git-graph-ru.png" width="45%" alt="Граф Git на русском"></a>
</p>
<p align="center">
  <a href="docs/images/git-graph-zh.png"><img src="docs/images/git-graph-zh.png" width="45%" alt="Git 图谱（中文）"></a>
</p>
<p align="center"><sub>English · Русский · 中文</sub></p>

## Localization

The interface ships in English, Russian, and Chinese and follows the harness's
active language (Settings → General → Language). The tab title, guide card,
toolbar, uncommitted-changes card, branch filter, commit details, diff controls,
and error titles and hints all come from the `gitGraph` locale namespace. Git's
own diagnostics are shown as captured. Repository content — branch names, tags,
and commit messages — is shown as-is. Adding a language means registering one
dictionary and making that locale available in DSH.

## Open it

- Open the right sidebar, pick **Git graph** from the guide page, or
- press `Ctrl+Shift+G` (`Cmd+Shift+G` on macOS).

The existing **Open sidebar** button in the conversation header opens the
sidebar; the plugin contributes the **Git graph** card to that sidebar. The
toolbar's refresh control (or `Ctrl+R` while the page has focus) fetches the
remotes and reloads the graph; the 10-second auto-refresh only re-reads local
data.

## What it shows

- **All branches** by default: `git log --all`, so local branches, remote
  branches, tags, and `HEAD` all appear with their reference labels.
- **Commit graph** with lanes and merge curves; the checked-out commit gets a
  small hill marker above its filled node. The graph and labels are drawn in
  the pane, not in an iframe.
- **Local/remote emphasis**: history reachable only from remote branches is
  drawn at about 55% opacity and remote branch labels are muted, while
  local-branch history stays at full strength. The checked-out commit is
  highlighted with a filled row, a bolder subject, and a hill marker above
  its node.
- **Uncommitted changes** in a collapsible card above the graph: staged,
  unstaged, untracked, and conflicted files, each with its status letter and,
  for tracked files, line counts. Each section header collapses its file list.
  Each section is grouped into the same compact folder tree as commit details,
  with per-folder counts; the folder/list toggle in the card header switches it
  to a flat list. Click a file to open its diff in the same resizable bottom
  pane as commit details, while the graph stays visible (untracked files open
  as an added file). Drag the pane's top edge or use its expand button; the
  close button dismisses it. The card is omitted while the working tree is
  clean; ahead/behind stays visible in the toolbar.
- **Commit details**: click a row to open a resizable pane below the graph
  while the graph stays visible. It shows the author, date, parents, message,
  and the changed files with status and line counts. Files are grouped by
  folder; a toggle switches to a flat list. Click a changed file to open its
  diff in the same bottom section, with a back button to the commit details;
  the pane's top edge can be dragged.
- **Branch filter** to restrict the graph to one local or remote branch, and
  **Load more** to extend the commit page.
- **Refresh from the remotes**: the refresh button (or `Ctrl+R`) runs
  `git fetch --all --prune` and then re-reads the repository, so new remote
  commits, remote-tracking branches, tags, and ahead/behind counts appear
  without pulling or merging. Auto-refresh every 10 seconds only re-reads
  local refs. A successful fetch shows a short confirmation; a failure leaves
  the graph in place and shows a retry banner.

## Requirements

- Git on the Host `PATH`. Windows, macOS, and Linux builds work.
- Network access and non-interactive Git credentials for the explicit fetch.
  Without them the local graph still opens and the fetch banner reports the
  failure.
- The DSH Web GUI, which provides `ctx.webServer`. The Host half registers one
  same-origin route, `/git-graph/*`, under the loopback server that already
  serves the GUI.

## How it works

The Host half is a small Git client. Read requests run a bounded set of read
commands (`rev-parse`, `for-each-ref`, `log`, `status --porcelain=v2`,
`diff --numstat`, `diff`, `show`) in the session's working directory, set
`GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=Never`, and
scrub ambient `GIT_DIR`/`GIT_WORK_TREE`/`GIT_INDEX_FILE` so the command cannot
be redirected to another repository. Those requests write nothing.

The explicit refresh first runs `GET /git-graph/fetch`, which executes
`git fetch --all --prune --no-recurse-submodules` with a 60-second limit. It
updates remote-tracking refs and downloads objects and tags reachable from the
fetched branches, but never changes the working tree, local branches, or
`HEAD`. It is the only request that uses the network or writes under `.git`;
the data reads themselves stay read-only.

The browser half registers the `git-graph` tab type with
`ctx.sidebarRightTabs`, its guide card, the `git.graph` shortcut, the body in
`sidebar.right.pane.tab`, and a chip title. It reads the Session's `cwd` from
`useSessions`, fetches the Host route, and lays the commits out in lanes with
cubic merge curves. Copy is registered in the host locale namespace
(`gitGraph`) from built-in English, Russian, and Chinese dictionaries, and
surfaces and text use `--dsw-alias-*` theme tokens; only lane colours use
the data-visualisation palette.

The route answers `GET`/`HEAD` on the loopback Web server. It refuses a `Host`
header that is not a spelling of the bound listener, which blocks DNS
rebinding, and refuses a `Sec-Fetch-Site: cross-site` request. It does not
verify the GUI's authentication token, so a local process that can already
reach the loopback port can read repository metadata and trigger that fetch;
that is the same local exposure as running `git` yourself. Reads are read-only;
the fetch updates remote-tracking refs and objects. Responses are not cached by
the browser (`Cache-Control: no-store`); the Host keeps a 1.5-second cache to
collapse near-simultaneous reads from two panes.

## Limitations

- Refresh fetches remotes (`git fetch --all --prune`) but never pulls, merges,
  rebases, checks out, pushes, creates branches, stashes, or commits.
- Fetch does not recurse into submodules and gives up after 60 seconds.
- A commit with more than 300 changed files lists the first 300 and reports the
  total.
- A page holds at most 2000 commits; a single response defaults to 300.
- Diffs are truncated at 500 KB and the viewer draws at most 2500 lines.
- Submodules and nested repositories appear as their recorded gitlink commit,
  not as their own graph.
- A very wide history compresses lanes; beyond about 25 active lanes the graph
  column clips rather than growing without bound.
- The Host route exists only in compositions that mount
  `@deepseek-ai/dsh-host-webserver` (the shipped Web bundle does).
- The route accepts the bound listener's `Host` spellings only, so a reverse
  proxy that presents a different host is refused by design.
- Lane colours are a data-visualisation palette (the Git Graph reference
  palette), not theme tokens; text, controls, and surfaces use `--dsw-alias-*`
  tokens and follow the active theme.

## Layout

```
git-graph/
├── cordis.patch.yml   Host row
├── index.js           Host route: Git reads and JSON
├── client.js          Tab type, guide card, graph UI, en/ru/zh copy
├── locale/*.json      Plugin Manager title and description (en/ru/zh)
├── docs/images/       Screenshots in English, Russian, and Chinese
├── icon.svg           Plugin icon
└── README.md
```
