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
import { hideSecrets } from './diffSecrets';
import { readStoredKey, toStoredKey } from './keyValue';
import { listOf, plural } from './text';

export type { ItemKind };

type S3Type = {
  label: string;
  /**
   * How Cribl reads the type's Access key and Secret key fields. `expression`: a constant or a
   * JavaScript expression, where a value with special characters belongs in quotes. `plain`: the
   * key exactly as it stands, so quotes would become part of the key.
   */
  keys: 'expression' | 'plain';
};

/**
 * The Source and Destination types that reach S3 with an AWS access key / secret key pair. Which
 * types take an expression is from Cribl's API spec (4.21): only the S3 and S3 data lake
 * Destinations do. Cribl's own S3 Source form takes both keys as plain text.
 */
const S3_TYPES: Record<ItemKind, Record<string, S3Type>> = {
  source: {
    s3: { label: 'Amazon S3', keys: 'plain' },
    s3_inventory: { label: 'Amazon S3 Inventory', keys: 'plain' },
    security_lake: { label: 'Amazon Security Lake', keys: 'plain' },
  },
  destination: {
    s3: { label: 'Amazon S3', keys: 'expression' },
    dl_s3: { label: 'Amazon S3 data lake', keys: 'expression' },
    security_lake: { label: 'Amazon Security Lake', keys: 'plain' },
  },
};

export const KINDS: ItemKind[] = ['source', 'destination'];
export const KIND_LABELS: Record<ItemKind, string> = { source: 'Source', destination: 'Destination' };

const AUTH_LABELS: Record<string, string> = {
  auto: 'Auto',
  manual: 'Manual',
  secret: 'Secret',
};

/** What the kinds of things that can use a secret are called in Cribl. */
const REFERENCE_LABELS: Record<string, string> = {
  inputs: KIND_LABELS.source,
  outputs: KIND_LABELS.destination,
  savedJobs: 'Collector',
};

/** Fields the API adds when reading a Source or Destination; they are not part of its configuration. */
const READ_ONLY_FIELDS = ['status', 'notifications', '__srcGroup', '__srcOverridden'];

/**
 * One S3 Source or Destination in one Worker Group. Deliberately holds no secret key: the list
 * response is reduced to these display fields as soon as it arrives.
 */
export type ItemRow = {
  /** Unique across kinds and Worker Groups. */
  id: string;
  kind: ItemKind;
  itemId: string;
  groupId: string;
  type: string;
  /** Where it reads from or writes to: a Source's queue, a Destination's bucket. */
  location: string;
  region: string;
  /** The authentication method and, when the row can't be selected, the reason. */
  auth: string;
  accessKey: string;
  /** The stored secret it takes its keys from; empty unless it uses Secret authentication. */
  secretId: string;
  /** True when this app can't change the keys it uses. */
  isDisabled: boolean;
};

/** Something that takes its keys from a secret. `label` is what Cribl calls it, e.g. "Source". */
export type SecretUser = { label: string; id: string };

/** A stored secret that at least one S3 Source or Destination takes its keys from. */
export type SecretInfo = {
  /** Unique across Worker Groups. */
  key: string;
  groupId: string;
  secretId: string;
  accessKey: string;
  /** Why this app can't change the secret, phrased to follow "is"; empty when it can. */
  lockedReason: string;
  /** Everything known to take its keys from the secret. */
  usedBy: SecretUser[];
  /** False when the Collectors and other things that use the secret could not be listed. */
  usersComplete: boolean;
};

/** Everything this app can update that currently uses one access key, across all Worker Groups. */
export type KeyGroup = {
  /** Unique: the access key, or a placeholder when none is set. */
  id: string;
  /** The access key as stored in Cribl; empty when none is set. */
  accessKey: string;
  rows: ItemRow[];
  groupIds: string[];
  secretIds: string[];
};

export type LoadResult = {
  rows: ItemRow[];
  secrets: SecretInfo[];
  groupCount: number;
  /** Worker Groups whose Sources or Destinations could not be read. */
  failures: { groupId: string; message: string }[];
};

export type Credentials = { accessKey: string; secretKey: string };

/** One thing an update writes to: a Source or Destination that holds its own keys, or a stored secret. */
export type UpdateTarget = {
  /** Unique across kinds and Worker Groups. */
  key: string;
  kind: ItemKind | 'secret';
  groupId: string;
  /** Source ID, Destination ID or secret ID. */
  name: string;
  /** The selected rows this target covers. One secret can cover several. */
  rows: ItemRow[];
  /** For a secret: everything that takes its keys from it, selected or not. */
  usedBy: SecretUser[];
  /** For a secret: false when the Collectors and other things that use it could not be listed. */
  usersComplete: boolean;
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

function authMethodOf(config: ItemConfig): string {
  // Saved without the field, a Source or Destination uses the default, Auto.
  return str(config.awsAuthenticationMethod) || 'auto';
}

/** The stored secret a Source or Destination takes its AWS keys from, or '' when it uses none. */
function secretIdOf(config: ItemConfig): string {
  return authMethodOf(config) === 'secret' ? str(config.awsSecret) : '';
}

function secretKeyOf(groupId: string, secretId: string): string {
  return `${groupId}/${secretId}`;
}

/** Bucket and queue are JavaScript expressions; show a plain quoted constant without its quotes. */
function displayExpression(expression: string): string {
  const literal = /^(['"`])([^'"`$]*)\1$/.exec(expression.trim());
  return literal ? literal[2] : expression;
}

/**
 * Why this app leaves the keys of a Manual Source or Destination alone, or '' when it can change
 * them. Overwriting either case below would not do what the user expects.
 */
function manualLock(kind: ItemKind, config: ItemConfig): string {
  // Cribl replaces a field bound to a variable with the variable's value when it runs.
  if (str(config.__template_awsApiKey) || str(config.__template_awsSecretKey)) return 'key bound to a variable';
  // An expression reads the key from somewhere else, such as a secret or an environment variable.
  const expression =
    S3_TYPES[kind][config.type].keys === 'expression' && readStoredKey(str(config.awsApiKey)).kind === 'expression';
  return expression ? 'key set by an expression' : '';
}

/** The access key a Manual Source or Destination holds, without the quotes an expression field adds. */
function manualAccessKey(kind: ItemKind, config: ItemConfig): string {
  const stored = str(config.awsApiKey);
  if (S3_TYPES[kind][config.type].keys === 'plain') return stored;
  const key = readStoredKey(stored);
  return key.kind === 'constant' ? key.value : '';
}

/** Why this app can't change the secret, or '' when it can. */
function secretLock(secret: SecretConfig): string {
  if (secret.secretType !== 'keypair') return 'not an API key pair';
  // A secret shared from a global secret folder is read-only inside the Worker Group.
  if (secret.readOnly === true || str(secret.folderId)) return 'managed outside this Worker Group';
  return '';
}

/** "Sources s3_in, sqs_in · Destination s3_out · Collector replay". */
export function describeUsers(users: SecretUser[]): string {
  return [...groupBy(users, (user) => user.label)]
    .map(([label, labelled]) => `${label}${labelled.length === 1 ? '' : 's'} ${labelled.map((user) => user.id).join(', ')}`)
    .join(' · ');
}

/** Reads one secret and what uses it. Never rejects: a secret that can't be read is reported as locked. */
async function loadSecret(
  groupId: string,
  secretId: string,
  known: Record<ItemKind, string[]>,
): Promise<SecretInfo> {
  const [secret, references] = await Promise.allSettled([
    getSecret(groupId, secretId),
    listSecretReferences(groupId, secretId),
  ]);

  // Sources and Destinations come from the lists this app already read; the references add Collectors.
  const users: Record<ItemKind, Set<string>> = {
    source: new Set(known.source),
    destination: new Set(known.destination),
  };
  const others: SecretUser[] = [];
  if (references.status === 'fulfilled') {
    for (const reference of references.value) {
      if (reference.type === 'inputs') users.source.add(reference.id);
      else if (reference.type === 'outputs') users.destination.add(reference.id);
      else others.push({ label: REFERENCE_LABELS[reference.type] ?? reference.type, id: reference.id });
    }
  }

  let accessKey = '';
  let lockedReason: string;
  if (secret.status === 'fulfilled') {
    accessKey = str(secret.value.apiKey);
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
    lockedReason,
    usedBy: [
      ...KINDS.flatMap((kind) => [...users[kind]].sort().map((id) => ({ label: KIND_LABELS[kind], id }))),
      ...others.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id)),
    ],
    usersComplete: references.status === 'fulfilled',
  };
}

function toRow(kind: ItemKind, groupId: string, config: ItemConfig, secrets: Map<string, SecretInfo>): ItemRow {
  const method = authMethodOf(config);
  const secretId = secretIdOf(config);
  const secret = secrets.get(secretKeyOf(groupId, secretId));

  let auth = AUTH_LABELS[method] ?? method;
  let accessKey = '';
  let isDisabled = true;
  if (method === 'manual') {
    const lock = manualLock(kind, config);
    if (lock) auth = `Manual (${lock})`;
    else accessKey = manualAccessKey(kind, config);
    isDisabled = lock !== '';
  } else if (secret) {
    auth = secret.lockedReason ? `Secret: ${secretId} (${secret.lockedReason})` : `Secret: ${secretId}`;
    accessKey = secret.accessKey;
    isDisabled = secret.lockedReason !== '';
  } else if (method === 'secret') {
    auth = 'Secret (none chosen)';
  }

  return {
    id: `${groupId}/${kind}/${config.id}`,
    kind,
    itemId: config.id,
    groupId,
    type: S3_TYPES[kind][config.type].label,
    location: displayExpression(str(kind === 'source' ? config.queueName : config.bucket)),
    region: str(config.region),
    auth,
    accessKey,
    secretId,
    isDisabled,
  };
}

/** Reads the S3 Sources and Destinations of every Worker Group, and the secrets they point to. */
export async function loadItems(): Promise<LoadResult> {
  const groups = await listWorkerGroups();
  const reads = groups.flatMap((group) => KINDS.map((kind) => ({ groupId: group.id, kind })));
  const settled = await Promise.allSettled(reads.map(({ kind, groupId }) => listItems(kind, groupId)));

  const s3Items: { kind: ItemKind; groupId: string; config: ItemConfig }[] = [];
  /** Every Source and Destination, of any type, by the secret it takes its AWS keys from. */
  const usersBySecret = new Map<string, Record<ItemKind, string[]>>();
  /** Only secrets that an S3 Source or Destination points to are ever read. */
  const wanted = new Map<string, { groupId: string; secretId: string }>();
  const failed = new Map<string, { kind: ItemKind; message: string }[]>();

  settled.forEach((result, index) => {
    const { groupId, kind } = reads[index];
    if (result.status === 'rejected') {
      failed.set(groupId, [...(failed.get(groupId) ?? []), { kind, message: errorMessage(result.reason) }]);
      return;
    }
    for (const config of result.value) {
      const secretId = secretIdOf(config);
      const key = secretKeyOf(groupId, secretId);
      if (secretId) {
        const users = usersBySecret.get(key) ?? { source: [], destination: [] };
        users[kind].push(config.id);
        usersBySecret.set(key, users);
      }
      if (!(config.type in S3_TYPES[kind])) continue;
      s3Items.push({ kind, groupId, config });
      if (secretId) wanted.set(key, { groupId, secretId });
    }
  });

  const secrets = await Promise.all(
    [...wanted].map(([key, { groupId, secretId }]) =>
      loadSecret(groupId, secretId, usersBySecret.get(key) ?? { source: [], destination: [] }),
    ),
  );
  const secretsByKey = new Map(secrets.map((secret) => [secret.key, secret]));
  const rows = s3Items.map(({ kind, groupId, config }) => toRow(kind, groupId, config, secretsByKey));

  const failures = [...failed].map(([groupId, reasons]) => {
    // A Worker Group that can't be read at all fails both reads the same way: say it once.
    const sameReason = reasons.length === KINDS.length && reasons.every((r) => r.message === reasons[0].message);
    const message = sameReason
      ? reasons[0].message
      : reasons.map((reason) => `${KIND_LABELS[reason.kind]}s: ${reason.message}`).join(' ');
    return { groupId, message };
  });
  return { rows, secrets, groupCount: groups.length, failures };
}

/** Groups the Sources and Destinations this app can update by the access key they use now. */
export function groupByAccessKey(rows: ItemRow[]): KeyGroup[] {
  const usable = rows.filter((row) => !row.isDisabled);
  return [...groupBy(usable, (row) => row.accessKey)].map(([accessKey, keyRows]) => ({
    id: accessKey || '(none)',
    accessKey,
    rows: keyRows,
    groupIds: [...new Set(keyRows.map((row) => row.groupId))].sort(),
    secretIds: [...new Set(keyRows.map((row) => row.secretId).filter(Boolean))].sort(),
  }));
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

/** "2 Sources", "2 Sources and 3 Destinations". Empty when there are neither. */
export function countByKind(items: { kind: string }[]): string {
  const parts = KINDS.map((kind) => {
    const count = items.filter((item) => item.kind === kind).length;
    return count > 0 ? plural(count, KIND_LABELS[kind]) : '';
  });
  return listOf(parts.filter(Boolean));
}

/**
 * Turns the selected rows into what will actually be written: each Manual Source or Destination
 * itself, and each secret once, however many of the selected rows use it.
 */
export function planUpdate(rows: ItemRow[], secrets: SecretInfo[]): UpdateTarget[] {
  const targets = new Map<string, UpdateTarget>();
  for (const row of rows) {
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
    });
  }
  return [...targets.values()];
}

/** "3 Destinations", "1 secret", "2 Sources, 3 Destinations, and 1 secret". */
export function describeTargets(targets: UpdateTarget[]): string {
  const secrets = targets.filter((target) => target.kind === 'secret').length;
  const parts = [countByKind(targets), secrets > 0 ? plural(secrets, 'secret') : ''].filter(Boolean);
  return parts.length > 0 ? listOf(parts) : 'nothing';
}

async function updateItem(kind: ItemKind, target: UpdateTarget, credentials: Credentials): Promise<void> {
  // The API replaces the whole Source or Destination, so start from its configuration as it is
  // right now rather than from the copy read when the table loaded.
  const current = await getItem(kind, target.groupId, target.name);
  if (!(current.type in S3_TYPES[kind])) {
    throw new Error(`This is no longer an S3 ${KIND_LABELS[kind]}. Refresh and try again.`);
  }
  if (authMethodOf(current) !== 'manual') {
    throw new Error('Authentication is no longer set to Manual. Refresh and try again.');
  }
  const lock = manualLock(kind, current);
  if (lock) throw new Error(`This now has its ${lock}. Refresh and try again.`);

  // A type that reads its key fields as expressions wants a key with special characters in quotes.
  // Every other type takes the key as it stands: quotes there would become part of the key.
  const write = S3_TYPES[kind][current.type].keys === 'expression' ? toStoredKey : (key: string) => key;
  const next: ItemConfig = {
    ...current,
    awsApiKey: write(credentials.accessKey),
    awsSecretKey: write(credentials.secretKey),
  };
  for (const field of READ_ONLY_FIELDS) delete next[field];
  await replaceItem(kind, target.groupId, target.name, next);
}

async function updateSecret(target: UpdateTarget, credentials: Credentials): Promise<void> {
  // Same as above: the API replaces the whole secret, so start from what it holds now. A secret
  // stores the key pair itself, not an expression, so the keys are written without quotes.
  const current = await getSecret(target.groupId, target.name);
  const lock = secretLock(current);
  if (lock) throw new Error(`This secret is ${lock}. Refresh and try again.`);

  const next: SecretConfig = {
    ...current,
    apiKey: credentials.accessKey,
    secretKey: credentials.secretKey,
  };
  await replaceSecret(target.groupId, target.name, next);
}

/**
 * Writes the new key pair to every target. Worker Groups run in parallel; the targets within one
 * Worker Group run one at a time, because they are saved to the same configuration files.
 */
export async function updateCredentials(
  targets: UpdateTarget[],
  credentials: Credentials,
  onProgress: (done: number) => void,
): Promise<UpdateResult[]> {
  let done = 0;
  const perGroup = [...groupBy(targets, (target) => target.groupId).values()].map(async (groupTargets) => {
    const results: UpdateResult[] = [];
    for (const target of groupTargets) {
      try {
        if (target.kind === 'secret') await updateSecret(target, credentials);
        else await updateItem(target.kind, target, credentials);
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
