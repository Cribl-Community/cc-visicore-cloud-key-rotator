// Thin client for the Cribl REST API. `fetch` to CRIBL_API_URL is proxied by the platform, which
// adds authentication — every path used here is declared in config/policies.yml.

declare global {
  interface Window {
    readonly CRIBL_API_URL: string;
    readonly CRIBL_BASE_PATH: string;
  }
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

type ItemsResponse<T> = { items?: T[]; count?: number };

/** Sources, Collectors and Destinations are read and written the same way, each under its own collection. */
export type ItemKind = 'source' | 'collector' | 'destination';

/** Cribl saves a Collector as a job. */
const COLLECTIONS: Record<ItemKind, string> = {
  source: 'system/inputs',
  collector: 'lib/jobs',
  destination: 'system/outputs',
};
const ITEM_NAMES: Record<ItemKind, string> = {
  source: 'Source',
  collector: 'Collector',
  destination: 'Destination',
};

/** A Source, Collector or Destination exactly as the API returns it. Kept opaque: updates send it back whole. */
export type ItemConfig = Record<string, unknown> & { id: string; type: string };

/** A stored secret as the API returns it. The API never returns the secret part itself. */
export type SecretConfig = Record<string, unknown> & { id: string; secretType: string };

/** Something that takes its credentials from a secret. `type` is e.g. `inputs` or `outputs`. */
export type SecretReference = { id: string; type: string };

export type WorkerGroup = {
  id: string;
  description?: string;
  /** The config version the Worker Group's workers were last deployed. */
  configVersion?: string;
};

export type VersionStatus = {
  files?: { path: string; index: string; working_dir: string }[];
};

/** One entry of a Worker Group's commit history. */
export type Commit = { hash: string; message: string; authorName: string; date: string };

/** One line of a file's diff. `hunk` marks a gap: lines the diff leaves out between two changes. */
export type DiffLine = { type: 'insert' | 'delete' | 'context' | 'hunk'; content: string };

/** The uncommitted changes to one file. `lines` is empty when the diff is too big to return. */
export type FileDiff = { path: string; added: number; deleted: number; tooBig: boolean; lines: DiffLine[] };

type RawCommit = { hash?: string; message?: string; author_name?: string; date?: string };
type RawFileDiff = {
  oldName?: string;
  newName?: string;
  addedLines?: number;
  deletedLines?: number;
  isTooBig?: boolean;
  blocks?: { lines?: { type?: string; content?: string }[] }[];
};

const seg = encodeURIComponent;

async function describeFailure(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const body = JSON.parse(text) as { message?: unknown; error?: unknown };
    const message = body.message ?? body.error;
    if (typeof message === 'string' && message) return message;
  } catch {
    // Not JSON: fall through.
  }
  if (res.status === 403) return 'Not authorized (403). Check the permissions granted to this app.';
  if (text && text.length <= 300) return text;
  return `Request failed (${res.status} ${res.statusText})`.trim();
}

const MAX_RATE_LIMIT_RETRIES = 4;

/** How long a 429 response asks us to wait, in ms. Defaults to 5s, never more than 30s. */
function retryDelay(res: Response): number {
  const seconds = Number(res.headers.get('retry-after'));
  return Math.min(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 5000, 30000);
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    let res: Response;
    try {
      res = await fetch(`${window.CRIBL_API_URL}${path}`, {
        method,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : 'Network request failed', 0);
    }
    // A bulk update can exceed the platform's per-app request rate. A rate-limited request was
    // not processed, so waiting and sending it again is safe.
    if (res.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
      await new Promise((resolve) => setTimeout(resolve, retryDelay(res)));
      continue;
    }
    if (!res.ok) throw new ApiError(await describeFailure(res), res.status);
    return (await res.json()) as T;
  }
}

function firstItem<T>(res: ItemsResponse<T>, what: string): T {
  const item = res.items?.[0];
  if (item === undefined) throw new ApiError(`The API returned no ${what}.`, 0);
  return item;
}

export async function listWorkerGroups(): Promise<WorkerGroup[]> {
  const res = await request<ItemsResponse<WorkerGroup>>('GET', '/products/stream/groups');
  return res.items ?? [];
}

export async function listItems(kind: ItemKind, groupId: string): Promise<ItemConfig[]> {
  const res = await request<ItemsResponse<ItemConfig>>('GET', `/m/${seg(groupId)}/${COLLECTIONS[kind]}`);
  return res.items ?? [];
}

export async function getItem(kind: ItemKind, groupId: string, itemId: string): Promise<ItemConfig> {
  const res = await request<ItemsResponse<ItemConfig>>(
    'GET',
    `/m/${seg(groupId)}/${COLLECTIONS[kind]}/${seg(itemId)}`,
  );
  return firstItem(res, ITEM_NAMES[kind]);
}

/** Replaces the whole item: the API has no partial update, so `config` must be complete. */
export async function replaceItem(
  kind: ItemKind,
  groupId: string,
  itemId: string,
  config: ItemConfig,
): Promise<void> {
  await request<unknown>('PATCH', `/m/${seg(groupId)}/${COLLECTIONS[kind]}/${seg(itemId)}`, config);
}

export async function getSecret(groupId: string, secretId: string): Promise<SecretConfig> {
  const res = await request<ItemsResponse<SecretConfig>>(
    'GET',
    `/m/${seg(groupId)}/system/secrets/${seg(secretId)}`,
  );
  return firstItem(res, 'secret');
}

/**
 * The Sources and Destinations in the Worker Group that take their credentials from the secret.
 * Cribl leaves out Collectors: tested against 4.21, one that uses the secret is not listed.
 */
export async function listSecretReferences(groupId: string, secretId: string): Promise<SecretReference[]> {
  const res = await request<ItemsResponse<SecretReference>>(
    'GET',
    `/m/${seg(groupId)}/system/secrets/${seg(secretId)}/refs`,
  );
  return res.items ?? [];
}

/** Replaces the secret: the API has no partial update, so `config` must be complete. */
export async function replaceSecret(groupId: string, secretId: string, config: SecretConfig): Promise<void> {
  await request<unknown>('PATCH', `/m/${seg(groupId)}/system/secrets/${seg(secretId)}`, config);
}

export async function getVersionStatus(groupId: string): Promise<VersionStatus> {
  const res = await request<ItemsResponse<VersionStatus>>('GET', `/m/${seg(groupId)}/version/status`);
  return firstItem(res, 'version status');
}

/** The Worker Group's commit history, newest first. Cribl returns the most recent commits only. */
export async function listCommits(groupId: string): Promise<Commit[]> {
  const res = await request<ItemsResponse<RawCommit>>('GET', `/m/${seg(groupId)}/version`);
  return (res.items ?? []).map((commit) => ({
    hash: commit.hash ?? '',
    message: commit.message ?? '',
    authorName: commit.author_name ?? '',
    date: commit.date ?? '',
  }));
}

/**
 * The diff of every uncommitted file in the Worker Group. Cribl's own line limit applies: the
 * platform refuses an app's request that carries a query string, so the limit can't be set here.
 */
export async function getUncommittedDiff(groupId: string): Promise<FileDiff[]> {
  const res = await request<ItemsResponse<{ diffJson?: RawFileDiff[] }>>('GET', `/m/${seg(groupId)}/version/diff`);
  return (res.items?.[0]?.diffJson ?? []).map((file) => ({
    // A deleted file has no new name.
    path: file.newName && file.newName !== '/dev/null' ? file.newName : (file.oldName ?? ''),
    added: file.addedLines ?? 0,
    deleted: file.deletedLines ?? 0,
    tooBig: file.isTooBig === true,
    lines: (file.blocks ?? []).flatMap((block, index) => [
      ...(index > 0 ? [{ type: 'hunk' as const, content: '' }] : []),
      ...(block.lines ?? []).map((line): DiffLine => ({
        type: line.type === 'insert' || line.type === 'delete' ? line.type : 'context',
        content: line.content ?? '',
      })),
    ]),
  }));
}

/** Commits only `files` in the Worker Group, leaving other pending changes uncommitted. */
export async function commitFiles(groupId: string, message: string, files: string[]): Promise<void> {
  await request<unknown>('POST', `/m/${seg(groupId)}/version/commit`, { message, files, effective: true });
}

/** The newest committed config version of the Worker Group, in the form deploy expects. */
export async function getConfigVersion(groupId: string): Promise<string> {
  const res = await request<ItemsResponse<string>>('GET', `/master/groups/${seg(groupId)}/configVersion`);
  return firstItem(res, 'config version');
}

export async function deployVersion(groupId: string, version: string): Promise<void> {
  await request<unknown>('PATCH', `/master/groups/${seg(groupId)}/deploy`, { version });
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
