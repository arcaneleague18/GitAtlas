import * as vscode from 'vscode';
import { randomUUID } from 'crypto';
import type { GitService } from '../services/git.service.js';
import type { ExtensionToWebviewMessage, WebviewToExtensionMessage } from '../engine/types.js';
import { validateGitIdentity, validateIdentityProfile, type GitIdentityProfile } from '../utils/git-identity.js';

type IdentityRequest = Extract<WebviewToExtensionMessage, {type:
  'request-identities' | 'save-identity' | 'delete-identity' | 'select-identity' | 'set-git-identity'
}>;

export class IdentityProfiles {
  constructor(
    private readonly gitService: GitService,
    private readonly identityState: vscode.Memento,
    private readonly postMessage: (message: ExtensionToWebviewMessage) => void,
  ) {}

  private profiles(): GitIdentityProfile[] {
    const profiles = vscode.workspace.getConfiguration('gitAtlas').get<GitIdentityProfile[]>('identityProfiles', []);
    if (!Array.isArray(profiles)) throw new Error('Git identity profiles must be an array.');
    return profiles.map(validateIdentityProfile);
  }

  private async identitySelectionKey(): Promise<string> {
    let root: string;
    try {
      root = await this.gitService.getRepositoryRoot();
    } catch {
      root = vscode.workspace.workspaceFolders?.[0]?.uri.toString() || 'default';
    }
    return `gitIdentity:${root}`;
  }

  async send(): Promise<void> {
    const profiles = this.profiles();
    const selected = this.identityState.get<string>(await this.identitySelectionKey(), '');
    // Profile storage is independent of Git configuration (including an uninitialized repository).
    const configured = await this.gitService.getGitIdentity().catch(() => ({ name: '', email: '' }));
    this.postMessage({
      type: 'identities-update', profiles,
      configured,
      selectedProfileId: profiles.some(profile => profile.id === selected) ? selected : '',
    });
  }

  resolve(id?: string): GitIdentityProfile | undefined {
    if (!id) return undefined;
    const profile = this.profiles().find(item => item.id === id);
    if (!profile) throw new Error('Selected identity no longer exists. Select a different identity.');
    return profile;
  }

  async handle(message: IdentityRequest): Promise<void> {
    try {
      const profiles = this.profiles();
      const key = await this.identitySelectionKey();
      if (message.type === 'save-identity') {
        const profile = validateIdentityProfile({ ...message.profile, id: message.profile?.id || randomUUID() });
        const updated = [...profiles.filter(item => item.id !== profile.id), profile];
        await vscode.workspace.getConfiguration('gitAtlas').update('identityProfiles', updated, vscode.ConfigurationTarget.Global);
        await this.identityState.update(key, profile.id);
      } else if (message.type === 'delete-identity') {
        if (!profiles.some(profile => profile.id === message.profileId)) throw new Error('Identity profile no longer exists.');
        const choice = await vscode.window.showWarningMessage('Delete this saved Git identity?', { modal: true }, 'Delete');
        if (choice !== 'Delete') return;
        await vscode.workspace.getConfiguration('gitAtlas').update('identityProfiles', profiles.filter(profile => profile.id !== message.profileId), vscode.ConfigurationTarget.Global);
        if (this.identityState.get(key) === message.profileId) await this.identityState.update(key, '');
      } else if (message.type === 'select-identity') {
        if (message.profileId !== '' && !profiles.some(profile => profile.id === message.profileId)) throw new Error('Identity profile no longer exists.');
        await this.identityState.update(key, message.profileId);
      } else if (message.type === 'set-git-identity') {
        const identity = validateGitIdentity(message.identity);
        if (message.scope !== 'local' && message.scope !== 'global') throw new Error('Invalid Git config scope.');
        const choice = await vscode.window.showWarningMessage(
          `Set ${message.scope === 'global' ? 'global' : 'repository'} Git identity to ${identity.name} <${identity.email}>?`,
          { modal: true, detail: message.scope === 'global' ? 'Affects all repositories unless overridden by repository config.' : 'Affects this repository only.' }, 'Apply');
        if (choice !== 'Apply') return;
        await this.gitService.setGitIdentity(identity, message.scope);
      }
      await this.send();
      this.postMessage({ type: 'identity-result', success: true,
        message: message.type === 'save-identity' ? 'Profile saved.' : undefined });
    } catch (error) {
      this.postMessage({ type: 'identity-result', success: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
