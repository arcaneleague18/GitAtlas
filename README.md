# Git commit identities

In the working-directory inspector's **Commit Changes** window, use **Commit as**
to select Git configuration or a saved identity. **Manage** lets you add, edit,
and delete named profiles containing a Git user name and email. Profiles are
stored in the user setting `gitAtlas.identityProfiles`; the selected profile is
remembered for each repository.

A selected profile sets both author and committer for a new commit without
modifying Git configuration. The confirmation preview shows the selected user.
Backdated commits also retain the selected identity. Amend continues to preserve
the original author.

To change `user.name` and `user.email` in Git configuration, enter the desired
values under **Manage**, select **This repository** or **Global (all repositories)**,
then choose **Apply to Git config** and confirm. Repository configuration overrides
global configuration. These settings do not switch GitHub sign-in or push credentials.

<div align="center">
  <p align="center">
   <img src="https://github.com/user-attachments/assets/19df2c08-4ccc-4c5d-8c1d-d59122bacd9d" width="20%" />
  </p>

  <h1>Git Atlas</h1>

  <p><strong>Transform Git into an interactive visual graph and explore your repository.</strong></p>

  [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
  [![VS Code](https://img.shields.io/badge/VS%20Code-1.90.0+-blueviolet.svg)](https://code.visualstudio.com/)
</div>

---

**Git Atlas** replaces the mental overhead of Git with a beautiful, interactive visual graph directly inside VS Code. Understand Git through visualization rather than memorizing commands — treating your repository as a navigable state machine.

<p align="center">
  <img alt="Git Atlas Main Interface" src="https://github.com/user-attachments/assets/fff24f7b-6a98-4e47-9d36-fc8608c2c40e" width="100%">
</p>

## Why Git Atlas?

- **Where am I?** Instantly see your `HEAD`, current branch, and repository state.
- **What can I do from here?** View valid Git actions based on your current node context.
- **What will happen if I do it?** Preview changes before executing them with dynamic visual highlighting.

The UI makes Git feel like navigating a flowchart instead of wrestling with a terminal. Now one can also learn new Git commands interactively while using this.

---

## Key Features

> ### Interactive Graph & Commit Panel

Visualize your entire commit history as a Directed Acyclic Graph (DAG). View uncommitted changes in the Working Directory node, and easily commit, amend, or stash files using the dedicated commit panel.
<p align="center">
  <video autoplay loop muted playsinline src="https://github.com/user-attachments/assets/99dd27d3-b7c3-4255-bbbc-e082e3a0938b" width="100%"></video>
</p>

> ### Backdating Commits

Need to backdate a commit? Easily set a custom commit date right from the commit panel. The date picker automatically constrains your choices so you can't pick a date older than the previous commit or in the future!
<p align="center">
  <video autoplay loop muted playsinline src="https://github.com/user-attachments/assets/d3447fa8-1e01-4562-b179-d88914a81601" width="100%"></video>
</p>

> ### Editing Commit Messages

Click any commit to edit its message. Git Atlas automatically handles `git commit --amend` for HEAD and guides you through rewriting history.
<p align="center">
  <video autoplay loop muted playsinline src="https://github.com/user-attachments/assets/c4dd79e4-5c27-44a9-8cab-3452a277652e" width="100%"></video>
</p>

> ### Purging Sensitive Files

Accidentally committed an `.env` file? Search for a file across your entire history and permanently purge it from all commits with a single click.
<p align="center">
  <video autoplay loop muted playsinline src="https://github.com/user-attachments/assets/96e35d4a-c0c5-4cca-b154-4ab851b8078a" width="100%"></video>
</p>

> ### Sensitive File Detection

Warns you if you are about to commit sensitive files (e.g., credentials, build caches) and offers a one-click option to add them to `.gitignore` and unstage them before committing.
<p align="center">
  <img alt="Sensitive File Detection" src="https://github.com/user-attachments/assets/5f18184f-f182-4731-8e11-37a7a245476b" width="100%">
</p>

---
## AI Features

> ### AI-Powered Git Agent

Ask questions, get repository-aware answers, and instruct the built-in AI agent to perform multi-step Git operations. It supports GitHub Copilot and open-source models!
<p align="center">
  <video autoplay loop muted playsinline src="https://github.com/user-attachments/assets/2fbb6c17-83c3-4186-85d6-a65df9d44437" width="100%"></video>
</p>

> ### AI Error Explanation

When any Git action fails, the extension immediately asks an available language model to explain *why* it failed and what you should do.

### Provider Configuration & Permissions

Git Atlas integrates seamlessly with VS Code's internal language models (like GitHub Copilot) via the `vscode.lm` API.

- **VS Code IDE**: No configuration needed! The extension will simply ask for permission to use **VS Code internal language models** and **GitHub access**.
- **Antigravity IDE**: The default `vscode.lm` models are not available here. To use the AI features, you will need to configure a custom API key in the extension settings (`gitTreeExplorer.ai.apiKey`).
  - **Tip/Trick:** If you have GitHub Copilot, you can use the [LM Proxy](https://marketplace.visualstudio.com/items?itemName=ryonakae.vscode-lm-proxy) extension from VS Code to expose it locally. Just select `lm-proxy` as your AI provider in the Git Atlas settings!

---

## Additional Features

- **Action Previews with Git Commands** — Before executing any action, a centered modal previews what will happen. It now displays the exact Git commands (e.g. `git push --force-with-lease` vs `git push --force`) that will run behind the scenes, alongside clear danger warnings for destructive operations. 
- **GitHub Integration** — Detects your remote and fetches Pull Requests, Issues, and CI/CD Action statuses. See CI badges and PR links directly on commits.
- **Git blame** opens a dedicated view beside the file, with grouped author, date and commit details aligned with line numbers and source code. Run **Git Atlas: Show Git Blame** from the Command Palette or editor menu, or choose **Blame** beside a file in the graph inspector. Save edits first. Open blame again to refresh the snapshot. Historical revisions and deleted files are supported.
- **Agent host sessions** are hidden by default. When Git Atlas finds session checkpoints, use **Show Agent Host Sessions** beside **Show Lost Commits** to display them. The graph and sidebar show the full local repository commit count even when only part of the graph is loaded. Session-only checkpoints and lost commits are excluded.
- **Undo and redo** use the arrows below the graph toolbar or Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z with the graph focused. Git Atlas remembers one local graph action per repository during the session. Undoing a commit returns its changes to the staging area. Switching, merging, rebasing, cherry-picking and hard resets require clean snapshots on both sides. Plain local branch creation and deletion are supported for branches without configuration. Git Atlas checks the repository again before restoring. Remote operations, discards and lost commit cleanup cannot be undone.
- **Squash merge** combines changes into one commit on your current branch. Choose **Merge** and select **Squash merge**. Commit or stash tracked changes first. If Git reports conflicts, resolve them, stage the files and commit manually.
- **Lost commits** appear as striped nodes when **Show Lost Commits** is enabled. Open the toolbar trash button, click one commit or Ctrl/Cmd-click several, then choose **Delete selected**. **Delete all lost commits** includes entries beyond the loaded graph. Confirming removes matching HEAD reflog entries, which may prevent recovery. Other reflogs and Git objects are left intact.

---

## Contributing

Contributions are welcome! Please open an issue or submit a pull request at https://github.com/arcaneleague18/GitAtlas.git if you'd like to help make Git Atlas even better.
