import {
  ApiError,
  commitFiles,
  deployVersion,
  type DiffLine,
  errorMessage,
  getConfigVersion,
  getItem,
  getSecret,
  getUncommittedDiff,
  getVersionStatus,
  type ItemConfig,
  type ItemKind,
  listCommits,
  listItems,
  listSecretReferences,
  listWorkerGroups,
  replaceItem,
  replaceSecret,
  type SecretConfig,
} from '../api/cribl';
import {
  awsIdentity,
  coveredTypes,
  CREDENTIALS,
  type CoveredType,
  type CredentialKind,
  type Holding,
  type Identity,
  locationOf,
  type NewCredential,
  readHolding,
  regionOf,
  secretsReferredTo,
  secretWithCredential,
  typeIdOf,
  unreadConnection,
  withCredential,
} from './credentials';
import { hideSecrets } from './diffSecrets';
import { listOf, plural } from './text';

export type { ItemKind };

/** In the order every list uses. */
export const KINDS: ItemKind[] = ['source', 'collector', 'destination'];
export const KIND_LABELS: Record<ItemKind, string> = {
  source: 'Source',
  collector: 'Collector',
  destination: 'Destination',
};

/** The names Cribl's list of what uses a secret has for the kinds this app knows. */
const REFERENCE_KINDS: Record<string, ItemKind> = {
  inputs: 'source',
  outputs: 'destination',
  savedJobs: 'collector',
};

/** Fields the API adds when reading an item; they are not part of its configuration. */
const READ_ONLY_FIELDS = ['status', 'notifications', 'history', 'savedState', '__srcGroup', '__srcOverridden'];

/**
 * One Source, Collector or Destination in one Worker Group. Deliberately holds nothing secret: the
 * list response is reduced to these display fields as soon as it arrives.
 */
export type ItemRow = {
  /** Unique across kinds and Worker Groups. An item that uses two credentials has a row for each. */
  id: string;
  kind: ItemKind;
  itemId: string;
  groupId: string;
  /** Cribl's ID of the type, e.g. `azure_blob`. Sources and Destinations share some. */
  typeId: string;
  type: string;
  /** Where it reads from or writes to: a queue, a bucket, a container, or event hubs. */
  location: string;
  region: string;
  /** The authentication method and, when the row can't be selected, the reason. */
  auth: string;
  credential: CredentialKind;
  /** Which credential it uses. */
  identity: Identity;
  /**
   * "Key 1 of 2" when others with the same identity hold a different key, as with the primary and
   * secondary key of one Event Hubs policy. Empty otherwise.
   */
  keyNote: string;
  /** The stored secret it takes its keys from; empty unless it uses Secret authentication. */
  secretId: string;
  /** True when this app can't change the keys it uses. */
  isDisabled: boolean;
};

/** Something that takes its keys from a secret. `label` is what Cribl calls it, e.g. "Source". */
export type SecretUser = { label: string; id: string };

/** A stored secret that at least one covered Source, Collector or Destination takes its keys from. */
export type SecretInfo = {
  /** Unique across Worker Groups. */
  key: string;
  groupId: string;
  secretId: string;
  /** The access key of an API key pair. Cribl does not return what any other type of secret holds. */
  accessKey: string;
  secretType: string;
  /** Why this app can't change the secret, phrased to follow "is"; empty when it can. */
  lockedReason: string;
  /** Everything known to take its keys from the secret. */
  usedBy: SecretUser[];
  /** False when the Collectors and other things that use the secret could not be listed. */
  usersComplete: boolean;
};

/** Everything this app can update that currently uses one credential, across all Worker Groups. */
export type KeyGroup = {
  id: string;
  credential: CredentialKind;
  identity: Identity;
  rows: ItemRow[];
  /**
   * Rows that may use the same connection string, or may not: one of the two is in a text secret,
   * and Cribl does not say what that holds. Offered, never assumed.
   */
  possibleRows: ItemRow[];
  groupIds: string[];
  secretIds: string[];
};

export type LoadResult = {
  rows: ItemRow[];
  secrets: SecretInfo[];
  groupCount: number;
  /** Worker Groups whose Sources, Collectors or Destinations could not be read. */
  failures: { groupId: string; message: string }[];
};

/** One thing an update writes to: something that holds its own keys, or a stored secret. */
export type UpdateTarget = {
  /** Unique across kinds and Worker Groups. */
  key: string;
  kind: ItemKind | 'secret';
  groupId: string;
  /** The ID of the Source, Collector, Destination or secret. */
  name: string;
  /** The selected rows this target covers. One secret can cover several. */
  rows: ItemRow[];
  /** For a secret: everything that takes its keys from it, selected or not. */
  usedBy: SecretUser[];
  /** For a secret: false when the Collectors and other things that use it could not be listed. */
  usersComplete: boolean;
  /** False when it may hold a different connection string. See `KeyGroup.possibleRows`. */
  isCertain: boolean;
};

export type UpdateResult = { target: UpdateTarget; ok: boolean; message: string };

export type DeployResult = {
  groupId: string;
  /** `committed` is a commit without a deploy. `skipped` means nothing was changed. */
  outcome: 'deployed' | 'committed' | 'skipped' | 'failed';
  message: string;
  /** True once this Worker Group's commit exists, so a retry does not commit twice. */
  committed: boolean;
  /** The files this attempt committed. */
  committedFiles: string[];
  /** True while the Worker Group's workers may still be using the old keys. */
  stillPending: boolean;
};

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function secretKeyOf(groupId: string, secretId: string): string {
  return `${groupId}/${secretId}`;
}

/** Why this app can't change the secret whatever it is used for, or '' when it can. */
function secretLock(secret: SecretConfig): string {
  // A secret shared from a global secret folder is read-only inside the Worker Group.
  return secret.readOnly === true || str(secret.folderId) ? 'managed outside this Worker Group' : '';
}

/** Why a secret of this type can't hold the credential, or '' when it can. */
function secretTypeLock(secretType: string, credential: CredentialKind): string {
  const { secretType: needed, wrongSecretType } = CREDENTIALS[credential];
  return secretType === needed ? '' : wrongSecretType;
}

/** "Sources s3_in, sqs_in · Destination s3_out · Collector replay". */
export function describeUsers(users: SecretUser[]): string {
  return [...groupBy(users, (user) => user.label)]
    .map(([label, labelled]) => `${label}${labelled.length === 1 ? '' : 's'} ${labelled.map((user) => user.id).join(', ')}`)
    .join(' · ');
}

/** Per kind, the IDs of what refers to one secret. */
type SecretUserIds = Record<ItemKind, string[]>;

/** Reads one secret and what uses it. Never rejects: a secret that can't be read is reported as locked. */
async function loadSecret(
  groupId: string,
  secretId: string,
  known: SecretUserIds,
  collectorsRead: boolean,
): Promise<SecretInfo> {
  const [secret, references] = await Promise.allSettled([
    getSecret(groupId, secretId),
    listSecretReferences(groupId, secretId),
  ]);

  // What the lists this app already read refer to, plus what Cribl itself reports.
  const users: Record<ItemKind, Set<string>> = {
    source: new Set(known.source),
    collector: new Set(known.collector),
    destination: new Set(known.destination),
  };
  const others: SecretUser[] = [];
  if (references.status === 'fulfilled') {
    for (const reference of references.value) {
      if (Object.hasOwn(REFERENCE_KINDS, reference.type)) users[REFERENCE_KINDS[reference.type]].add(reference.id);
      else others.push({ label: reference.type, id: reference.id });
    }
  }

  let accessKey = '';
  let secretType = '';
  let lockedReason: string;
  if (secret.status === 'fulfilled') {
    accessKey = str(secret.value.apiKey);
    secretType = secret.value.secretType;
    lockedReason = secretLock(secret.value);
  } else if (secret.reason instanceof ApiError && secret.reason.status === 404) {
    lockedReason = 'not found';
  } else {
    lockedReason = `unreadable: ${errorMessage(secret.reason)}`;
  }

  return {
    key: secretKeyOf(groupId, secretId),
    groupId,
    secretId,
    accessKey,
    secretType,
    lockedReason,
    usedBy: [
      ...KINDS.flatMap((kind) => [...users[kind]].sort().map((id) => ({ label: KIND_LABELS[kind], id }))),
      ...others.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id)),
    ],
    usersComplete: references.status === 'fulfilled' && collectorsRead,
  };
}

/** Which credential something uses, when it takes it from a secret. */
function secretIdentity(holding: Holding, secret: SecretInfo | undefined, scope: string, rowId: string): Identity {
  if (holding.identity) return holding.identity;
  // A client secret is identified by its client ID, so only these two are left.
  return holding.kind === 'storage' || holding.kind === 'eventhub'
    ? unreadConnection(holding.kind, scope, secret?.key ?? rowId)
    : awsIdentity(secret?.accessKey ?? '');
}

/** One credential of one covered item. Short-lived: `holding` still has the secret part. */
type LoadedItem = {
  id: string;
  kind: ItemKind;
  groupId: string;
  config: ItemConfig;
  type: CoveredType;
  holding: Holding;
};

function toRow(item: LoadedItem, secret: SecretInfo | undefined, scope: string, keyNote: string): ItemRow {
  const { id, kind, groupId, config, type, holding } = item;
  let auth = holding.methodLabel;
  let isDisabled = true;
  if (holding.method === 'manual') {
    if (holding.lock) auth = `Manual (${holding.lock})`;
    isDisabled = holding.lock !== '';
  } else if (secret) {
    const lock = secret.lockedReason || secretTypeLock(secret.secretType, holding.kind);
    auth = lock ? `Secret: ${secret.secretId} (${lock})` : `Secret: ${secret.secretId}`;
    isDisabled = lock !== '';
  } else if (holding.method === 'secret') {
    auth = 'Secret (none chosen)';
  }

  return {
    id,
    kind,
    itemId: config.id,
    groupId,
    typeId: typeIdOf(kind, config),
    type: type.label,
    location: locationOf(type, config),
    region: regionOf(type, config),
    auth,
    credential: holding.kind,
    identity: secretIdentity(holding, secret, scope, id),
    keyNote,
    secretId: holding.secretId,
    isDisabled,
  };
}

/** For each item whose identity is shared by items with a different key: which of those keys it holds. */
function noteDifferentKeys(items: LoadedItem[]): Map<string, string> {
  const notes = new Map<string, string>();
  const readable = items.filter(({ holding }) => holding.identity?.known && holding.secretPart);
  for (const sharing of groupBy(readable, ({ holding }) => holding.identity!.id).values()) {
    const keys = [...new Set(sharing.map(({ holding }) => holding.secretPart))];
    if (keys.length === 1) continue;
    for (const { id, holding } of sharing) {
      notes.set(id, `Key ${keys.indexOf(holding.secretPart) + 1} of ${keys.length}`);
    }
  }
  return notes;
}

/** Reads the covered items of every Worker Group, and the secrets they point to. */
export async function loadItems(): Promise<LoadResult> {
  const groups = await listWorkerGroups();
  const reads = groups.flatMap((group) => KINDS.map((kind) => ({ groupId: group.id, kind })));
  const settled = await Promise.allSettled(reads.map(({ kind, groupId }) => listItems(kind, groupId)));

  const items: LoadedItem[] = [];
  /** Every item, of any type, by the secrets it refers to. */
  const usersBySecret = new Map<string, SecretUserIds>();
  /** Only secrets that a covered item points to are ever read. */
  const wanted = new Map<string, { groupId: string; secretId: string }>();
  /** The namespace of the connection string in a secret, from whatever uses it and names one. */
  const scopes = new Map<string, string>();
  const failed = new Map<string, { kind: ItemKind; message: string }[]>();

  settled.forEach((result, index) => {
    const { groupId, kind } = reads[index];
    if (result.status === 'rejected') {
      failed.set(groupId, [...(failed.get(groupId) ?? []), { kind, message: errorMessage(result.reason) }]);
      return;
    }
    for (const config of result.value) {
      for (const secretId of secretsReferredTo(config)) {
        const key = secretKeyOf(groupId, secretId);
        const users = usersBySecret.get(key) ?? { source: [], collector: [], destination: [] };
        users[kind].push(config.id);
        usersBySecret.set(key, users);
      }
      coveredTypes(kind, config).forEach((type, purpose) => {
        const id = `${groupId}/${kind}/${config.id}${purpose > 0 ? `#${purpose}` : ''}`;
        const holding = readHolding(type, config, id);
        items.push({ id, kind, groupId, config, type, holding });
        if (!holding.secretId) return;
        const key = secretKeyOf(groupId, holding.secretId);
        wanted.set(key, { groupId, secretId: holding.secretId });
        if (holding.scope) scopes.set(key, holding.scope);
      });
    }
  });

  const secrets = await Promise.all(
    [...wanted].map(([key, { groupId, secretId }]) =>
      loadSecret(
        groupId,
        secretId,
        usersBySecret.get(key) ?? { source: [], collector: [], destination: [] },
        !failed.get(groupId)?.some((failure) => failure.kind === 'collector'),
      ),
    ),
  );
  const secretsByKey = new Map(secrets.map((secret) => [secret.key, secret]));
  const keyNotes = noteDifferentKeys(items);
  const rows = items.map((item) => {
    const key = secretKeyOf(item.groupId, item.holding.secretId);
    return toRow(item, secretsByKey.get(key), scopes.get(key) ?? '', keyNotes.get(item.id) ?? '');
  });

  const failures = [...failed].map(([groupId, reasons]) => {
    // A Worker Group that can't be read at all fails every read the same way: say it once.
    const sameReason = reasons.length === KINDS.length && reasons.every((r) => r.message === reasons[0].message);
    const message = sameReason
      ? reasons[0].message
      : reasons.map((reason) => `${KIND_LABELS[reason.kind]}s: ${reason.message}`).join(' ');
    return { groupId, message };
  });
  return { rows, secrets, groupCount: groups.length, failures };
}

/** True when the two may hold the same connection string and this app has no way to tell. */
function mayMatch(a: Identity, b: Identity): boolean {
  if (a.known && b.known) return false;
  return a.scope === b.scope || a.scope === '' || b.scope === '';
}

/** Groups what this app can update by the credential it uses now. */
export function groupByKey(rows: ItemRow[]): KeyGroup[] {
  const usable = rows.filter((row) => !row.isDisabled);
  return [...groupBy(usable, (row) => row.identity.id)].map(([id, keyRows]) => {
    const { credential, identity } = keyRows[0];
    return {
      id,
      credential,
      identity,
      rows: keyRows,
      possibleRows: usable.filter(
        (row) => row.credential === credential && row.identity.id !== id && mayMatch(row.identity, identity),
      ),
      groupIds: [...new Set(keyRows.map((row) => row.groupId))].sort(),
      secretIds: [...new Set(keyRows.map((row) => row.secretId).filter(Boolean))].sort(),
    };
  });
}

export function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const bucket = groups.get(k);
    if (bucket) bucket.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

/** One row per item: an item that uses the same credential for two purposes counts once. */
export function uniqueItems(rows: ItemRow[]): ItemRow[] {
  return [...new Map(rows.map((row) => [`${row.groupId}/${row.kind}/${row.itemId}`, row])).values()];
}

function kindCounts(items: { kind: string }[]): string[] {
  return KINDS.map((kind) => {
    const count = items.filter((item) => item.kind === kind).length;
    return count > 0 ? plural(count, KIND_LABELS[kind]) : '';
  }).filter(Boolean);
}

/** "2 Sources", "2 Sources, 1 Collector, and 3 Destinations". Empty when there are none. */
export function countByKind(items: { kind: string }[]): string {
  return listOf(kindCounts(items));
}

/**
 * Turns everything that uses a credential, or may use it, into what can be written: each Manual
 * item itself, and each secret once, however many rows use it.
 */
export function planUpdate({ rows, possibleRows }: KeyGroup, secrets: SecretInfo[]): UpdateTarget[] {
  const targets = new Map<string, UpdateTarget>();
  for (const row of [...rows, ...possibleRows]) {
    const isCertain = rows.includes(row);
    if (!row.secretId) {
      const key = `${row.kind}:${row.groupId}/${row.itemId}`;
      targets.set(key, {
        key,
        kind: row.kind,
        groupId: row.groupId,
        name: row.itemId,
        rows: [row],
        usedBy: [],
        usersComplete: true,
        isCertain,
      });
      continue;
    }
    const secretKey = secretKeyOf(row.groupId, row.secretId);
    const key = `secret:${secretKey}`;
    const existing = targets.get(key);
    if (existing) {
      existing.rows.push(row);
      continue;
    }
    const info = secrets.find((secret) => secret.key === secretKey);
    targets.set(key, {
      key,
      kind: 'secret',
      groupId: row.groupId,
      name: row.secretId,
      rows: [row],
      usedBy: info?.usedBy ?? [{ label: KIND_LABELS[row.kind], id: row.itemId }],
      usersComplete: info?.usersComplete ?? false,
      isCertain,
    });
  }
  return [...targets.values()];
}

/** "3 Destinations", "1 secret", "2 Sources, 3 Destinations, and 1 secret". */
export function describeTargets(targets: UpdateTarget[]): string {
  const secrets = targets.filter((target) => target.kind === 'secret').length;
  const parts = [...kindCounts(targets), ...(secrets > 0 ? [plural(secrets, 'secret')] : [])];
  return parts.length > 0 ? listOf(parts) : 'nothing';
}

async function updateItem(kind: ItemKind, target: UpdateTarget, credential: NewCredential): Promise<void> {
  // The API replaces the whole item, so start from its configuration as it is right now rather than
  // from the copy read when the table loaded.
  const current = await getItem(kind, target.groupId, target.name);
  const [found] = coveredTypes(kind, current)
    .map((type) => ({ type, holding: readHolding(type, current, target.key) }))
    .filter(({ holding }) => holding.kind === credential.kind);
  if (!found) {
    throw new Error(`This ${KIND_LABELS[kind]} no longer uses an ${CREDENTIALS[credential.kind].label}. Refresh and try again.`);
  }
  const { type, holding } = found;
  if (holding.method !== 'manual') {
    throw new Error('Authentication is no longer set to Manual. Refresh and try again.');
  }
  if (holding.lock) throw new Error(`This now has its ${holding.lock}. Refresh and try again.`);

  const next = withCredential(type, current, credential);
  for (const field of READ_ONLY_FIELDS) delete next[field];
  await replaceItem(kind, target.groupId, target.name, next);
}

async function updateSecret(target: UpdateTarget, credential: NewCredential): Promise<void> {
  // Same as above: the API replaces the whole secret, so start from what it holds now.
  const current = await getSecret(target.groupId, target.name);
  const lock = secretLock(current) || secretTypeLock(current.secretType, credential.kind);
  if (lock) throw new Error(`This secret is ${lock}. Refresh and try again.`);
  await replaceSecret(target.groupId, target.name, secretWithCredential(current, credential));
}

/**
 * Writes the new credential to every target. Worker Groups run in parallel; the targets within one
 * Worker Group run one at a time, because they are saved to the same configuration files.
 */
export async function updateCredentials(
  targets: UpdateTarget[],
  credential: NewCredential,
  onProgress: (done: number) => void,
): Promise<UpdateResult[]> {
  let done = 0;
  const perGroup = [...groupBy(targets, (target) => target.groupId).values()].map(async (groupTargets) => {
    const results: UpdateResult[] = [];
    for (const target of groupTargets) {
      try {
        if (target.kind === 'secret') await updateSecret(target, credential);
        else await updateItem(target.kind, target, credential);
        results.push({ target, ok: true, message: 'Updated' });
      } catch (err) {
        results.push({ target, ok: false, message: errorMessage(err) });
      }
      done += 1;
      onProgress(done);
    }
    return results;
  });
  return (await Promise.all(perGroup)).flat();
}

const CONFIG_FILES: Record<UpdateTarget['kind'], string> = {
  source: 'inputs',
  collector: 'jobs',
  destination: 'outputs',
  secret: 'secrets',
};

/** The config file an update of `target` is saved in, relative to the configuration root. */
export function fileSavedTo(target: Pick<UpdateTarget, 'kind' | 'groupId'>): string {
  return `groups/${target.groupId}/local/cribl/${CONFIG_FILES[target.kind]}.yml`;
}

/** Per Worker Group, the config files this session saved new keys to and has not seen committed. */
export type SavedFiles = Record<string, string[]>;

/** A commit that is made but not yet deployed. */
export type WaitingCommit = { hash: string; message: string; author: string; date: string };

/** One uncommitted file of a Worker Group, with secret values hidden from its diff. */
export type ChangedFile = {
  path: string;
  /** True when this session saved new keys to the file. */
  savedHere: boolean;
  added: number;
  deleted: number;
  /** Empty when the diff is too big or could not be read. */
  lines: DiffLine[];
  /** Why there are no lines to show, when there are none. */
  noDiffReason: string;
};

/** Commits made but not deployed in one Worker Group, before this app commits anything. */
export type WaitingCommits =
  | { state: 'none'; deployedVersion: string }
  | {
      state: 'pending';
      deployedVersion: string;
      latestVersion: string;
      /** Newest first. Empty when the history could not be read or does not reach the deployed version. */
      commits: WaitingCommit[];
      /** Why `commits` is empty, when it is. */
      note: string;
    }
  | { state: 'unknown'; message: string };

/** Everything a commit & deploy of one Worker Group would involve, read before the user confirms. */
export type GroupChanges = {
  groupId: string;
  /** Every uncommitted file: the ones this session saved keys to first, then the rest by path. */
  files: ChangedFile[];
  /** Set when the uncommitted files could not be read. */
  changesError: string;
  waiting: WaitingCommits;
};

/** What to do with one Worker Group: commit and deploy it, commit it only, or leave it alone. */
export type DeployAction = 'deploy' | 'commit' | 'skip';

/** Cribl reports versions as abbreviated commit hashes, not always of the same length. */
function sameVersion(a: string, b: string): boolean {
  return a.startsWith(b) || b.startsWith(a);
}

async function loadWaitingCommits(groupId: string, deployedVersion: string | undefined): Promise<WaitingCommits> {
  if (!deployedVersion) return { state: 'unknown', message: 'Cribl did not report the deployed version.' };
  let latestVersion: string;
  try {
    latestVersion = await getConfigVersion(groupId);
  } catch (err) {
    return { state: 'unknown', message: errorMessage(err) };
  }
  if (sameVersion(deployedVersion, latestVersion)) return { state: 'none', deployedVersion };

  try {
    const history = await listCommits(groupId);
    // Everything newer than the commit the workers run is waiting.
    const deployedAt = history.findIndex((commit) => sameVersion(commit.hash, deployedVersion));
    if (deployedAt === -1) {
      const note = `More than ${history.length} commits are waiting, or the history does not include the deployed version.`;
      return { state: 'pending', deployedVersion, latestVersion, commits: [], note };
    }
    const commits = history.slice(0, deployedAt).map((commit) => ({
      hash: commit.hash,
      message: commit.message,
      author: commit.authorName,
      date: commit.date,
    }));
    return { state: 'pending', deployedVersion, latestVersion, commits, note: '' };
  } catch (err) {
    const note = `The commit history could not be read: ${errorMessage(err)}`;
    return { state: 'pending', deployedVersion, latestVersion, commits: [], note };
  }
}

async function loadGroupChanges(
  groupId: string,
  keyFiles: string[],
  deployedVersion: string | undefined,
): Promise<GroupChanges> {
  const [status, diff, waiting] = await Promise.all([
    getVersionStatus(groupId).then(
      (value) => ({ ok: true as const, value }),
      (err: unknown) => ({ ok: false as const, message: errorMessage(err) }),
    ),
    getUncommittedDiff(groupId).then(
      (value) => ({ ok: true as const, value }),
      (err: unknown) => ({ ok: false as const, message: errorMessage(err) }),
    ),
    loadWaitingCommits(groupId, deployedVersion),
  ]);

  if (!status.ok) return { groupId, files: [], changesError: status.message, waiting };

  const files = (status.value.files ?? [])
    .map(({ path }): ChangedFile => {
      const base = { path, savedHere: keyFiles.includes(path), added: 0, deleted: 0, lines: [] };
      if (!diff.ok) return { ...base, noDiffReason: `Diff unavailable: ${diff.message}` };
      const file = diff.value.find((entry) => entry.path === path);
      if (!file) return { ...base, noDiffReason: 'No diff available' };
      return {
        ...base,
        added: file.added,
        deleted: file.deleted,
        lines: hideSecrets(file.lines),
        noDiffReason: file.tooBig || file.lines.length === 0 ? 'Too big to show' : '',
      };
    })
    .sort((a, b) => Number(b.savedHere) - Number(a.savedHere) || a.path.localeCompare(b.path));

  return { groupId, files, changesError: '', waiting };
}

/** The files ticked until the user says otherwise: only the ones this session saved new keys to. */
export function defaultSelection(changes: GroupChanges): string[] {
  return changes.files.filter((file) => file.savedHere).map((file) => file.path);
}

/**
 * Reads, per Worker Group, its uncommitted files and the commits already waiting to be deployed.
 * Never rejects: whatever could not be read is reported inside the result.
 */
export async function loadDeployChanges(saved: SavedFiles): Promise<GroupChanges[]> {
  const deployed = new Map<string, string | undefined>();
  try {
    for (const group of await listWorkerGroups()) deployed.set(group.id, group.configVersion);
  } catch {
    // Each Worker Group then reports that its deployed version is unknown.
  }
  return Promise.all(
    Object.keys(saved)
      .sort()
      .map((groupId) => loadGroupChanges(groupId, saved[groupId], deployed.get(groupId))),
  );
}

export type DeployRequest = {
  groupId: string;
  message: string;
  /** False to commit without deploying. */
  deploy: boolean;
  /** The files to commit. Those with nothing uncommitted are left out. */
  files: string[];
  /** The files this session saved new keys to. While one stays uncommitted, workers keep the old keys. */
  keyFiles: string[];
  /** True to resume after a commit that succeeded but was not deployed, without committing again. */
  alreadyCommitted: boolean;
};

/**
 * Commits the requested files in the Worker Group — only those — and, when asked to, deploys the
 * Worker Group.
 */
export async function commitAndDeploy(request: DeployRequest): Promise<DeployResult> {
  const { groupId, deploy } = request;
  let committed = request.alreadyCommitted;
  let committedFiles: string[] = [];
  let step = 'Checking pending changes';
  try {
    const status = await getVersionStatus(groupId);
    const uncommitted = new Set((status.files ?? []).map((entry) => entry.path));
    const pending = committed ? [] : request.files.filter((file) => uncommitted.has(file));
    if (pending.length > 0) {
      step = 'Commit';
      await commitFiles(groupId, request.message, pending);
      committed = true;
      committedFiles = pending;
    }
    // Keys saved by this app that this run leaves uncommitted can't reach the workers yet.
    const keysUncommitted = request.keyFiles.some((file) => uncommitted.has(file) && !pending.includes(file));
    const withKeysNote = (text: string) =>
      keysUncommitted ? `${text}. The new keys are still uncommitted, so workers keep the old keys.` : text;

    if (!deploy) {
      return committed
        ? {
            groupId,
            outcome: 'committed',
            message: 'Committed, not deployed. Workers keep the old keys until this Worker Group is deployed.',
            committed,
            committedFiles,
            stillPending: true,
          }
        : {
            groupId,
            outcome: 'skipped',
            message: 'None of the chosen files has uncommitted changes, so nothing was committed.',
            committed,
            committedFiles,
            stillPending: true,
          };
    }

    step = 'Deploy';
    const version = await getConfigVersion(groupId);
    if (!committed) {
      // Nothing was committed here, so deploy only if a commit is actually waiting.
      const group = (await listWorkerGroups()).find((entry) => entry.id === groupId);
      if (group?.configVersion && sameVersion(group.configVersion, version)) {
        return {
          groupId,
          outcome: 'skipped',
          message: withKeysNote(`Nothing to commit or deploy: workers already run version ${version}`),
          committed,
          committedFiles,
          stillPending: keysUncommitted,
        };
      }
    }
    await deployVersion(groupId, version);
    return {
      groupId,
      outcome: 'deployed',
      message: withKeysNote(committed ? `Deployed version ${version}` : `Nothing to commit. Deployed version ${version}`),
      committed,
      committedFiles,
      stillPending: keysUncommitted,
    };
  } catch (err) {
    const reason = errorMessage(err).replace(/[.\s]+$/, '');
    const tail = committed && deploy ? ' The commit succeeded, so retrying only deploys.' : '';
    return {
      groupId,
      outcome: 'failed',
      message: `${step} failed: ${reason}.${tail}`,
      committed,
      committedFiles,
      stillPending: true,
    };
  }
}
