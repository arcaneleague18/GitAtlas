# Git Atlas refactoring decisions

The starting point was v0.2.7 plus the staged session and count changes. In the previous 20 commits the Git service changed eight times, the graph provider seven times, and both copies of the graph contract five times each. Locations below refer to the starting tree.

## One contract across the webview boundary

- src/engine/types.ts and webview/src/types.ts duplicate graph data, actions, identities and messages. The browser copy omits purge lifecycle messages. Derive wire snapshots by changing only the map representation.
- src/engine/types.ts has unused sidebar models and aliases for stash operations. Node details lack the stash index that command previews access through a cast.
- ActionButton and ActionPreviewPanel each list icons. Preview, confirmation, executor and service repeat merge strategy types, flags and defaults.

## Keep action inputs local to a request

- action-executor.ts:280 mutates graph nodes during confirmation. A later selection can see old names and messages. The tag pickers differ only in prompts. Preserve destructive confirmation and explicit cancellation.
- ActionPreviewPanel.tsx:365 and :862 build different payloads. The impact summary, command list and actual submission should use the same selected options. Separate pure command formatting and impact descriptions from the dialog.
- action-engine.ts repeats operation guards and takes unused graph inputs. Keep distinct rules for detached HEAD, current branches, conflicts, published history, protected merge commits and lost commits.

## Give Git history a single owner

- git.service.ts:34-359 repeats log parsing, ref filters and orphan handling. state-engine.ts mixes scheduling, pagination, hash resolution and graph construction. Preserve independent session limits, Windows command-line batches and reflog revalidation.
- Git status and rebase file checks are repeated during refresh. GitHub context and remote changes currently depend on separate mutable state. Keep polling for external ref changes and debounce file events.
- Rebase editor scripts share temporary file lifecycle concerns. Paused operations can outlive the initial command.

## Separate host workflows from VS Code registration

- Both providers own webview bootstrap, nonce and asset resolution. Keep graph workers and AI mode distinct. graph-panel.provider.ts repeats identity persistence, working directory refresh, history rewrite checks, conflict handling and operation transitions.
- ai-assistant.provider.ts mixes model discovery and Git preparation with transport. Preserve cancellation, timeouts and approval per write. Tool metadata and prepared state should travel with the operation.
- extension.ts and sidebar.provider.ts duplicate refresh scheduling and display lookups.

## Make the graph store own selection and presentation data

- Toolbar, NodeInspector and CommitIdentityPicker each subscribe to messages. Rebase responses depend on a second DOM event. Stale responses can overwrite a later selection. GraphView and Toolbar both construct lost selections.
- graph.store.ts mixes layout scheduling and projection. Toolbar repeats search projections and listeners. Four components calculate relative dates separately. Keep worker timeout, retry and layout generation checks, graph search limits and keyboard shortcuts.

## Verify observable behavior

- Eight test files bundle their own TypeScript fixture. Several depend on private provider methods. Share loading mechanics, retain isolated host mocks and real temporary repositories, and check results through the public interface.

## Review and verification

- Graph data and the message protocol live in src/shared/graph.ts. Structural edges and user actions have separate types. The two runtimes share merge command generation and rebase normalization. Git CLI records stay in the extension.
- Graph assembly, display projection, branch colors, commit search and selection now have separate owners. Details and action responses are accepted only for the selected node. File search indicates when the target is outside the loaded graph.
- Branch actions carry the selected local name, including names containing slashes. The host validates the target against the latest graph before prompting. Push execution receives the chosen remote. Opening a conflict editor leaves the conflicting content for the user to resolve.
- Git owns paused rebase message files until continue or abort. Rewording matches Git's actual abbreviation and command form. An invalid base cannot silently select a root rebase.
- The agent runner approves a prepared operation with resolved arguments. Cancellation stops waits while allowing an in-flight Git mutation to settle. Tests now use model and webview messages to verify cancellation and history isolation.
- Retained special cases include missing Git configuration, optional model and GitHub availability, detached HEAD, annotated tags, Git editor shell quoting on Windows, cleanup after cancelled operations, layout worker timeouts and the host's fallback refresh interval. No tests are disabled.
- Extension and webview type checks, production bundles and 43 automated tests passed. The graph integration test uses real repository projection and store logic with a simulated host and layout boundary. Layout has separate worker scheduling and large-history tests. Native VS Code interaction and live provider accounts were outside these checks.
