export interface GitIdentity {
  name: string;
  email: string;
}

export interface GitIdentityProfile extends GitIdentity {
  id: string;
  label: string;
}

/** Git strips angle brackets and control characters from identities; reject them instead. */
export function validateGitIdentity(value: GitIdentity): GitIdentity {
  if (!value || typeof value.name !== 'string' || typeof value.email !== 'string') {
    throw new Error('Enter a Git user name and email.');
  }
  const name = value.name.trim();
  const email = value.email.trim();
  if (!name || !email || /[\x00-\x1f\x7f<>]/.test(name + email) || /\s/.test(email)) {
    throw new Error('Enter a nonempty name and email without control characters or angle brackets.');
  }
  return { name, email };
}

export function validateIdentityProfile(value: GitIdentityProfile): GitIdentityProfile {
  const identity = validateGitIdentity(value);
  if (typeof value.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value.id)
      || typeof value.label !== 'string' || !value.label.trim() || /[\x00-\x1f\x7f]/.test(value.label)) {
    throw new Error('The identity profile needs a valid ID and label.');
  }
  return { ...identity, id: value.id, label: value.label.trim() };
}