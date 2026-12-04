# Git graph

A Git graph in the DSH right sidebar: every local and remote branch, the commit
graph, and the working tree's uncommitted changes, without leaving the harness.

<p align="center">
  <a href="docs/images/git-graph-en.png"><img src="docs/images/git-graph-en.png" width="32%" alt="Git graph in English"></a>
  <a href="docs/images/git-graph-ru.png"><img src="docs/images/git-graph-ru.png" width="32%" alt="Git graph in Russian"></a>
  <a href="docs/images/git-graph-zh.png"><img src="docs/images/git-graph-zh.png" width="32%" alt="Git graph in Chinese"></a>
</p>

## What it does

- **Commit graph** of all branches with reference labels, lanes, and merge
  curves. History reachable only from remote branches is dimmed; the
  checked-out commit is highlighted.
- **Uncommitted changes** in a card above the graph: staged, unstaged,
  untracked, and conflicted files, grouped by folder with per-folder counts,
  status letters, and line counts.
- **Details on click**: a commit opens its author, message, and changed files;
  any file opens its diff in a resizable bottom pane while the graph stays
  visible.
- **Branch filter**, refresh from the remotes, and a 10-second auto-refresh of
  local state.
- **Several repositories**: the tab opens with a folder-style list of the
  repositories found in the workspace folder (three levels deep), each with its
  branch and counts of modified, deleted, and untracked files. Open one for its
  graph; the back arrow returns to the list.

Open it from the right sidebar (**Git graph**) or with `Ctrl+Shift+G`
(`Cmd+Shift+G`).

## Install

1. In DSH, open **Plugins** → **Add plugin** and choose this folder, or paste
   its absolute path.
2. Make sure Git is on the `PATH`.
3. Open the right sidebar and pick **Git graph**.

No configuration. The interface follows the DSH language (English, Russian,
Chinese).

## Notes

Read-only: it reads history and working-tree state, and the refresh button runs
`git fetch --all --prune`. It never commits, pulls, pushes, or changes the
working tree.

Graph layout and the 12-colour lane palette follow
[mhutchie/vscode-git-graph](https://github.com/mhutchie/vscode-git-graph) (MIT);
the implementation is original and built on the DSH Client Slot API.
