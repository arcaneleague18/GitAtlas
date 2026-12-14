import { useEffect, useState } from 'react';
import { postMessage } from '../vscode';
import type { ExtensionToWebviewMessage, GitIdentity, GitIdentityProfile } from '../types';

interface Props {
  onChange: (profile: GitIdentityProfile | undefined) => void;
  disabled: boolean;
}

export function CommitIdentityPicker({ onChange, disabled }: Props) {
  const [profiles, setProfiles] = useState<GitIdentityProfile[]>([]);
  const [configured, setConfigured] = useState<GitIdentity>({ name: '', email: '' });
  const [selectedId, setSelectedId] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<GitIdentityProfile>({ id: '', label: '', name: '', email: '' });
  const [scope, setScope] = useState<'local' | 'global'>('local');
  const [error, setError] = useState('');
  const [saveStatus, setSaveStatus] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    const receive = (event: MessageEvent<ExtensionToWebviewMessage>) => {
      const message = event.data;
      if (message.type === 'identities-update') {
        setProfiles(message.profiles);
        setConfigured(message.configured);
        setSelectedId(message.selectedProfileId);
        onChange(message.profiles.find(profile => profile.id === message.selectedProfileId));
        const saved = message.profiles.find(profile => profile.id === message.selectedProfileId);
        if (saved) setDraft(saved);
      } else if (message.type === 'identity-result') {
        setError(message.error || '');
        if (!message.success || message.message) {
          setIsSaving(false);
          setSaveStatus(message.message || '');
        }
      }
    };
    window.addEventListener('message', receive);
    postMessage({ type: 'request-identities' });
    return () => window.removeEventListener('message', receive);
  }, [onChange]);

  const selected = profiles.find(profile => profile.id === selectedId);
  const validDraft = draft.name.trim() && draft.email.trim();

  return (
    <div className="commit-identity-picker">
      <label htmlFor="commit-identity">Commit as</label>
      <div className="commit-identity-row">
        <select id="commit-identity" value={selectedId} disabled={disabled} onChange={event => {
          const id = event.target.value;
          setSelectedId(id);
          onChange(profiles.find(profile => profile.id === id));
          postMessage({ type: 'select-identity', profileId: id });
        }}>
          <option value="">Git config{configured.name ? ` — ${configured.name} <${configured.email}>` : ' — not configured'}</option>
          {profiles.map(profile => (
            <option key={profile.id} value={profile.id}>{profile.label} — {profile.name} &lt;{profile.email}&gt;</option>
          ))}
        </select>
        <button type="button" disabled={disabled || isSaving} aria-expanded={editing} onClick={() => {
          setEditing(!editing);
          setError('');
          setSaveStatus('');
          setDraft(selected || { id: '', label: '', ...configured });
        }}>Manage</button>
      </div>
      <small>Profiles apply to new commits only. Amend keeps the original author. GitHub sign-in is unchanged.</small>
      {editing && (
        <div className="commit-identity-editor">
          <div className="commit-identity-row">
            <strong>{draft.id ? 'Edit profile' : 'New profile / Git config'}</strong>
            <button type="button" disabled={disabled || isSaving} onClick={() => {
              setDraft({ id: '', label: '', name: '', email: '' });
              setSaveStatus('');
              setError('');
            }}>New profile</button>
          </div>
          <label>Profile label
            <input value={draft.label} disabled={disabled} placeholder="Work, Personal…" onChange={event => setDraft({ ...draft, label: event.target.value })} />
          </label>
          <label>Git user name
            <input value={draft.name} disabled={disabled} autoComplete="off" onChange={event => setDraft({ ...draft, name: event.target.value })} />
          </label>
          <label>Git user email
            <input value={draft.email} disabled={disabled} autoComplete="off" onChange={event => setDraft({ ...draft, email: event.target.value })} />
          </label>
          <div className="commit-identity-row">
            <button type="button" disabled={disabled || isSaving || !validDraft || !draft.label.trim()} onClick={() => {
              setIsSaving(true);
              setError('');
              setSaveStatus('');
              // The extension host creates IDs; webview crypto is not always available.
              postMessage({ type: 'save-identity', profile: draft });
            }}>{isSaving ? 'Saving…' : 'Save profile'}</button>
            {draft.id && profiles.some(profile => profile.id === draft.id) && (
              <button type="button" disabled={disabled} onClick={() => postMessage({ type: 'delete-identity', profileId: draft.id })}>Delete profile</button>
            )}
          </div>
          <div className="commit-identity-row">
            <select aria-label="Git config scope" disabled={disabled} value={scope} onChange={event => setScope(event.target.value as 'local' | 'global')}>
              <option value="local">This repository</option>
              <option value="global">Global (all repositories)</option>
            </select>
            <button type="button" disabled={disabled || !validDraft} onClick={() => postMessage({ type: 'set-git-identity', identity: { name: draft.name, email: draft.email }, scope })}>Apply to Git config</button>
          </div>
          <small>Git config is changed only when you explicitly apply it. Repository settings override global settings.</small>
        </div>
      )}
      {error && <div className="commit-identity-error" role="alert">{error}</div>}
      {saveStatus && <small role="status">{saveStatus}</small>}
    </div>
  );
}