# Changelog

All notable changes to the "git-atlas" extension will be documented in this file.

## [0.2.10] - 2026-12-23

### Added
- Ctrl/Cmd-click commits on the graph or in Interactive Rebase to apply squash, fixup, drop, pick, edit or reword in bulk. Review the sequence before starting.
- **Inspect predicted conflicts** from each conflicting file in an action preview. A read-only comparison shows current content beside Git's predicted result, including conflict markers and base content for text conflicts, without starting a merge or changing the working tree.

### Fixed
- Find Commits & Tags and file/folder history search navigate to and highlight commits without opening the commit inspector automatically. Clicking a graph commit still opens its details.

## [0.2.9] - 2026-12-16

### Added
- **Git blame** opens an organized view with grouped author, date and commit details beside line numbers and source code. Use **Show Git Blame** in the editor or **Blame** in the commit inspector.
- **Undo and redo** restore the most recent supported local graph action during the current session. Use the toolbar arrows or Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z with the graph focused. Git Atlas checks the repository before restoring and stops if the state has changed. Remote actions, discarded files and lost commit cleanup are excluded.

### Fixed
- **Lost commit cleanup** now handles gaps in Git’s reflog numbering without reporting a false “HEAD reflog changed” error.

## [0.2.8] - 2026-12-15

### Added
- **Show Agent Host Sessions** appears beside **Show Lost Commits** when the repository contains agent checkpoints. Sessions are hidden by default. Showing them preserves the current page of repository commits.

### Changed
- **Repository totals** in the sidebar and graph now count the full local history, even when only part of the graph is loaded. Agent-only checkpoints and lost commits are excluded regardless of visibility.
- **File history search** marks commits outside the loaded graph so selecting an unavailable result no longer leaves the inspector loading.
- **Internal organization** now shares message definitions and merge and rebase logic between the extension and webview. Git operations, graph layout, and AI tool execution have separate modules.

### Fixed
- **GitHub status badges** show the hourglass only when an actual commit status is pending. Commits with no reported statuses show no badge.
- **Branch actions** preserve the selected branch when several branches point to one commit. Pushes respect the remote shown in the preview.
- **Interactive rebase** retains edited commit messages across pauses and rejects invalid base revisions. Rewording supports abbreviated Git commands and custom hash lengths.
- **Conflict resolution** opens the editor without automatically accepting changes. The graph shows the working directory even when conflicts are the only changes.
- **Graph selection** ignores late responses for previously selected commits and clears lost commits from the selection when they are recovered or removed.

## [0.2.7] - 2026-12-14

### Added
- **Squash merge** combines changes into one commit on the current branch with an optional custom message. Commit or stash tracked changes first. If conflicts occur, resolve them, stage the files, and commit manually.
- **Lost commit cleanup** lets you delete a single lost commit from the inspector or use the toolbar trash button with **Show Lost Commits** enabled. Click to select one commit or Ctrl/Cmd-click to select several. **Delete all lost commits** includes commits beyond the loaded graph. After confirmation, Git Atlas removes matching HEAD reflog entries, which can make recovery impossible. Other reflogs and Git objects remain intact.
- **Commit identity profiles** let you save and select a name and email in the commit panel. Use a profile for a commit without changing Git settings, or explicitly apply it to the repository or global Git configuration.
- **Progress notifications** stay visible while Git operations such as commits, pushes, and history rewrites run.

### Fixed
- **Lost commit detection** now checks reachability across all Git refs, so a truncated graph no longer causes reachable commits to appear lost. Git Atlas checks again before deletion to protect commits recovered since selection.

## [0.2.6] - 2026-11-22

### Changed
- **Shared AI Agent Runner:** Unified VS Code language models and compatible API providers behind the same validation, approval, execution, cancellation, and history policies. Every write now requires approval for its specific arguments.
- **Large Repository Performance:** Moved Dagre layout calculations into a background worker and cached positions and edge routes when graph topology and spacing are unchanged. Preserved the existing graph design, controls, and animations.
- **Efficient Refreshes:** Coalesced overlapping repository refresh requests and stopped broadcasting unchanged graph snapshots. GitHub issues, pull requests, and CI statuses refresh independently of local changes.
- **Bounded History Loading:** "Load More" now adds 500 commits at a time, up to 10,000, instead of doubling the loaded history.

### Fixed
- **AI Execution Safety:** Denial stops dependent actions; invalid tool arguments are rejected before Git execution; commit references resolve to full hashes; filename operands use literal pathspecs and option boundaries.
- **AI Commit Guardrails:** Commits no longer stage files implicitly. The graph and agent share sensitive-file, conflict, staged-file, and index-change checks.
- **AI Run Lifecycle:** Prevented overlapping runs and stale chat updates. Added request timeouts and explicit completion when execution limits are reached. Clearing chat cancels the active run without allowing late output to repopulate it.
- **AI Context and Rendering:** Kept tool-call/result transactions together when trimming history, bounded model inputs and tool outputs, corrected conflict-only status reporting, and replaced raw HTML rendering with escaped React Markdown elements.
- **Large Graph Freezes and Crashes:** Replaced recursive Dagre and Graphlib traversals with iterative equivalents and indexed nodes by rank to avoid repeated full-graph scans. Verified layout with a 10,000-commit linear history and a 2,000-commit merge-heavy history.
- **Initial Graph Rendering:** Prevented React Flow from mounting every offscreen commit card for measurement in large histories. Visible cards retain their existing styling and are measured normally.
- **Layout Failure Recovery:** Layout errors and timeouts now clear the loading state, preserve the previous graph, and offer a Retry action. Outdated layout results cannot overwrite newer graph updates.
- **Git Filename Handling:** Corrected status parsing for filenames containing spaces, Unicode, quotes, tabs, or newlines, including rename destinations and conflicted files.
- **AI Response Streaming:** Buffered server-sent events across network chunks to prevent lost response text and incomplete tool-call arguments.
- **Annotated Tag Placement:** Resolved annotated tags to their referenced commits so they attach to the correct graph nodes.
- **HEAD CI Status:** Corrected the current-commit lookup used when fetching GitHub CI status.

### Added
- **Stop Agent:** The send button becomes a Stop control during execution. In-flight Git commands settle before another run can begin, and no subsequent actions start after cancellation.
- **Regression Tests:** Added coverage for Git status parsing, tag targets, AI streaming, Dagre layout parity, large histories, worker caching and scheduling, and repository refresh behavior. Publishing now runs extension type checks and regression tests before building.

## [0.2.5] - 2026-11-03

### Added
- **Find Commits & Tags Search (`Ctrl+F` / `Cmd+F`):** Added a dedicated search button in the top toolbar and global keyboard shortcut (`Ctrl+F` / `Cmd+F`) to search across commit messages, full and short SHA hashes, tag names, and branch names in real time.
- **Dedicated Checked-Out Commit (HEAD) Section:** The currently checked-out commit is now prominently separated into its own section above "Recent Commits", styled with gold accent borders and a `● HEAD` indicator. Older checked-out commits in history are cleanly distinguished from recent commits.
- **Cinematic Zoom-Out Swoop Camera Flight:** Upgraded graph camera navigation with a frame-synced `requestAnimationFrame` flight controller using a quintic ease-in-out curve. During camera travel, the viewport smoothly pulls back along a parabolic swoop arc to give a panoramic overview of the surrounding branch graph before settling into the target commit.

### Fixed
- **Unix Timestamp Formatting:** Replaced raw seconds timestamp parsing with human-readable relative dates (`getCommitTimeAgo`, e.g. `23m ago`, `6d ago`, `2w ago`) and full datetime hover tooltips, resolving the `1/21/1970` epoch display issue.

## [0.2.4] - 2026-10-16

### Added
- **File History Search Commit Navigation:** Clicking any commit result in the "Search File/Folder in History" modal smoothly pans the canvas, focuses, and highlights that commit node in the graph. The viewport automatically centers the node offset to the left side, keeping it completely clear of the search popup and inspector panel on the right.
- **HEAD Commit Pulsing Pale Yellow Glow:** The active HEAD commit node now features an elegant pale yellow border and soft breathing glow pulse animation, making the repository's current HEAD immediately identifiable in dense, multi-branch graphs.

### Changed
- **Right-Aligned Search Popup Layout:** Positioned the "Search File/Folder in History" popup to open downwards and towards the right side of the screen relative to the toolbar, leaving all branch lines and commit nodes on the left side unobstructed.
- **Persistent Search State:** Search queries and results now persist across toggles and background interactions, preventing accidental loss of search context until cleared.

### Fixed
- **Stable Deterministic Branch Colors:** Fixed branch color instability when switching branches. Branch color assignments are now deterministic and preserved across branch switches instead of re-shuffling the palette.

## [0.2.3] - 2026-10-09

### Added
- **Merge Conflict Resolution Flow:** When attempting to merge a branch that contains conflicts, the operation is no longer completely blocked. The Action Preview modal now provides a "Resolve Conflicts" button instead of "Proceed", which initiates the merge and directly opens the first conflicted file in VS Code's editor / merge editor.
- **Merge in Progress Toolbar Badge:** When a repository is in an active merge state (due to paused merge conflicts), a pulsing "Merge in progress" badge appears in the top toolbar (matching the rebase indicator). Clicking the badge opens a dropdown with options to Resolve Conflicts, Complete Merge (after resolving and staging), or Abort Merge.
- **Merge State Inspector Banner:** The Node Inspector now displays an active "Merge in Progress" banner during merge conflicts, showing the count of conflicted files and providing one-click actions to Resolve Conflicts, Complete Merge, or Abort Merge.

## [0.2.2] - 2026-10-08

### Added
- **Interactive Pull Modal:** Added a dedicated modal dialog for the Pull button in the graph toolbar. Users can select any remote branch to pull into their active branch, or select the "All Branches" mode to fetch all remotes and synchronize tracking branches. Includes live Git command preview, `--rebase`, and `--autostash` options.

### Fixed
- **Push Untracked / New Branches (`--set-upstream`):** Pushing from a commit node previously passed an empty branch parameter, falling back to a bare `git push` which failed on untracked branches with `fatal: The current branch has no upstream branch`. Git Atlas now accurately detects the target branch, checks whether an upstream tracking branch is already configured, and automatically attaches `--set-upstream` to publish new branches cleanly. The action preview modal and graph impact indicators now reflect the exact command and upstream setup.
- **Purge From History Splitting the Graph:** Purging a file previously force-pushed only the current branch, so every other remote branch kept the old history and the next fetch showed it as a disconnected duplicate graph. Purge now fetches all remotes first, rewrites every branch and tag, and force-pushes every rewritten branch (plus tags that already exist on the remote). Branches that fail to push (e.g. protected branches) are reported individually. Re-running the purge on an already-split repository reconnects the branches.

## [0.2.1] - 2026-10-02
### Added
- **Configurable Graph Node and Rank Spacing:** Added `gitAtlas.graph.nodeSpacing` (horizontal spacing between parallel branches, default: 360, range: 80–1000) and `gitAtlas.graph.rankSpacing` (vertical spacing between parent and child commits, default: 60, range: 30–600) to extension settings. Changes update the graph layout in real time without reloading.
- **Curated 16-Color Palette:** Updated the branch color palette with 16 visually distinct, high-contrast hues distributed across the 360-degree color wheel to eliminate duplicate and confusing shades.
- **Dynamic Gap-Maximizing Hue Generator:** When a repository has more than 16 branches, new colors are dynamically generated by calculating the largest angular gap between existing assigned hues and placing the new color at its exact midpoint.


### Fixed
- **Branch Color Inconsistency on Main Trunk:** Resolved an issue where commits along the primary branch (`main`/`master`) could be hijacked by secondary or remote branch pointers sitting on ancestor merge commits, causing nodes and edges on the trunk to display mismatched colors.
- **Deterministic Branch Color Priority:** Pre-assigned colors deterministically so that the current branch and primary branches (`main`, `master`) always receive stable primary color slots across graph refreshes.
- **Unbroken First-Parent Propagation:** Color propagation now traces the full first-parent line of the primary trunk down to the root, ensuring all trunk commits and edges remain uniform and secondary branches cleanly terminate at fork points.
- **Merge Edge Color Continuity:** Merge edges now adopt the color of the incoming merged-in branch with animated dashing to visually highlight code origin.
- **Cleaned Empty CSS Rulesets:** Removed empty ruleset warnings in `graph.css`.

## [0.2.0] - 2026-09-30
### Added
- **Interactive Rebase:** Full interactive rebase modal allowing users to visually reorder, pick, squash, fixup, edit, drop, and reword commits before executing the rebase sequence.
- **Rebase in Progress Toolbar Control:** Added a pulsing indicator button in the top-right toolbar when a rebase is paused or active. Clicking it displays a dropdown with quick actions to Continue, Skip This Commit, or Abort Rebase.
- **Create Tracking Branch:** Added a dedicated action button for remote branches in the inspector (directly below switch branch) to create a local branch that tracks the selected remote branch, complete with pre-execution command previews.
- **Commit and Push Confirmation Modals:** Added confirmation dialogs for commit and push operations featuring real-time pre-flight checks against remote repositories (such as checking whether remote is ahead, diverged, or up-to-date) to prevent accidental overwrites.
- **Backdating Command Previews:** Added live Git command previews when backdating commits so users can review the exact command before executing.
- **Co-author Section:** Added support in the inspector to easily append co-author attribution trailers to commit messages.
- **Tag Action Dropdown:** When tags exist on a commit, the Tag action button displays a dropdown menu providing four options: Create a new tag, Push tags to remote, Delete a tag, and Delete tag from remote, complete with live command previews and multi-tag selection.

### Fixed
- **Rebase State Detection:** Resolved workspace root path resolution issues where `git rev-parse --git-path rebase-merge` returned paths relative to the workspace, causing file system checks to fail.
- **Interactive Rebase Pause Handling:** Corrected pause handling during interactive rebases so pausing on commit edits or conflicts correctly updates repository state rather than falsely reporting premature completion.
- **Interactive Rebase Validation:** Added safeguards in the interactive rebase modal preventing all commits from being dropped, along with real-time in-modal execution error alerts.

## [0.1.6] - 2026-09-13
### Added
- **Eager Copilot Authorization:** The extension now asks for GitHub Copilot language model permissions as soon as you open a repository, ensuring a smoother initial AI chat experience without interruptions.
- **Model Selector UI:** The AI model selector has been seamlessly integrated into the chat input box. It now automatically lists available LLMs, deduplicates entries, and filters out incompatible routing models (like VS Code's `Auto` router) to ensure agentic workflows run flawlessly.

### Fixed
- **AI Tool Re-approval:** Fixed a bug where a rejected tool call wouldn't correctly transition back to an executing state if the user manually re-approved it later.
- **Agentic Loop Streaming:** Prevented the chat input field from prematurely re-enabling itself while the AI agent is still actively streaming a multi-step tool execution.
- **Tool Icons:** Added missing descriptive labels and icons for stash operations (`apply`, `pop`, `drop`) and commit modification (`reword`, `delete`) in the AI chat UI.
- **Reflog Robustness:** Hardened the time-travel (Lost Commits) feature by batching reflog queries (preventing OS command-line overflow crashes on large graphs) and deduplicating queries for much faster load times.


## [0.1.5] - 2026-09-04
### Added
- **Pull Button:** Added a dedicated pull from remote button in the toolbar to pull changes from the remote repository.

## [0.1.4] - 2026-09-01
### Added
- **Directory Purging:** The "Purge from History" feature now recursively supports entire folders/directories, completely removing them from all commits in the repository.

### Fixed
- Fixed a bug where purging files or folders with spaces in their names (e.g. `uml diagrams`) would silently fail and spin indefinitely because the path wasn't quoted correctly in the underlying `filter-branch` command.

## [0.1.3] - 2026-08-31
### Added
- **Command Previews:** View the exact Git commands that will be executed for actions like Push, Force Push, Merge, and Commit Rewording before confirming. Now one can also learn commands while using this.
- **Disabled Reason Tooltips:** Added contextual tooltips explaining why a button is disabled when hovering over grayed-out buttons across the interface (Toolbar, Node Inspector, Action Menu).
- **Custom Merge Messages:** Added the ability to specify a custom commit message when performing a Merge action via the Action Preview panel.

### Fixed
- Fixed an issue where cancelling a destructive history action (like Purge from History) would block the button from being used again.
- Fixed denial looping for AI assistant.
- **Commit Guardrails:** The primary commit button in the working directory view is now disabled if 0 files are staged, preventing accidental commits.
- Fixed an issue where diff stats and file lists were not displaying for merge commits (updated `diff-tree` to use `--first-parent`).

## [0.1.2] - 2026-08-26
### Added
- Added native support for the `lm-proxy` AI provider.
- Added configuration guide for Antigravity IDE users regarding `vscode.lm` and `lm-proxy`.

### Fixed
- Fixed trailing slash bug when providing a custom AI API Base URL.

## [0.1.1] - 2026-08-24
### Added
- Automated deployment to both VS Code Marketplace and Open VSX Registry.

### Changed
- Converted relative SVG images to absolute GitHub URLs to fix rendering issues in the marketplace.

## [0.1.0] - Initial Release
- Interactive, time-traveling Git tree graph view.
- Built-in Agentic AI Assistant for executing complex repository commands.
- View branch topology, switch branches, and create tags visually.
