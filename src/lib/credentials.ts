// Where each covered type keeps its credential, how to tell which credential it is without showing
// anything secret, and how to write a new one. Field names are from Cribl's API spec (4.21).

import type { ItemConfig, ItemKind, SecretConfig } from '../api/cribl';
import { enteredKey, readStoredKey, toStoredKey } from './keyValue';

/**
 * The kinds of credential this app replaces.
 * - `aws`: an AWS access key and its secret key.
 * - `eventhub`: an Azure Event Hubs connection string, which holds a policy's shared access key.
 * - `storage`: an Azure Storage connection string, which holds an account key or a shared access signature.
 * - `client`: the client secret of a Microsoft Entra ID application, which both Azure services accept.
 */
export type CredentialKind = 'aws' | 'eventhub' | 'storage' | 'client';

type CredentialInfo = {
  label: string;
  /** What is replaced, for sentences: "the new …". */
  noun: string;
  /** The type of stored secret that can hold it. */
  secretType: string;
  /** Why a secret of any other type can't be used, phrased to follow "is". */
  wrongSecretType: string;
};

export const CREDENTIALS: Record<CredentialKind, CredentialInfo> = {
  aws: {
    label: 'AWS access key',
    noun: 'key',
    secretType: 'keypair',
    wrongSecretType: 'not an API key pair',
  },
  eventhub: {
    label: 'Event Hubs connection string',
    noun: 'connection string',
    secretType: 'text',
    wrongSecretType: 'not a text secret',
  },
  storage: {
    label: 'Azure Storage connection string',
    noun: 'connection string',
    secretType: 'text',
    wrongSecretType: 'not a text secret',
  },
  client: {
    label: 'Entra ID client secret',
    noun: 'client secret',
    secretType: 'text',
    wrongSecretType: 'not a text secret',
  },
};

export const CREDENTIAL_KINDS = Object.keys(CREDENTIALS) as CredentialKind[];

type ConnectionKind = 'eventhub' | 'storage';

/** A new credential, ready to be written. */
export type NewCredential =
  | { kind: 'aws'; accessKey: string; secretKey: string }
  | { kind: ConnectionKind; connectionString: string }
  | { kind: 'client'; clientSecret: string };

type Fields = Record<string, unknown>;

export type CoveredType = {
  label: string;
  /** Path to the object that holds the credential fields. Empty when they are at the top level. */
  at: string[];
  /** Which set of credential fields the type has. */
  fields: 'aws' | 'sasl' | 'amqp' | 'blob';
  /**
   * True when Cribl reads the type's key fields as a constant or a JavaScript expression, where a
   * value with special characters belongs in quotes. False when it takes the key exactly as it
   * stands, so quotes would become part of the key.
   */
  expression: boolean;
};

const aws = (label: string, expression: boolean, at: string[] = []): CoveredType => ({
  label,
  at,
  fields: 'aws',
  expression,
});

const azure = (label: string, fields: CoveredType['fields'], at: string[] = []): CoveredType => ({
  label,
  at,
  fields,
  expression: false,
});

/** By kind and type. A type with two entries uses two credentials, each for a different purpose. */
const COVERED = {
  source: {
    s3: [aws('Amazon S3', false)],
    s3_inventory: [aws('Amazon S3 Inventory', false)],
    security_lake: [aws('Amazon Security Lake', false)],
    azure_blob: [azure('Azure Blob Storage', 'blob')],
    azure_vnet_flow_log: [azure('Azure VNet Flow Logs', 'blob')],
    eventhub: [azure('Azure Event Hubs', 'sasl', ['sasl'])],
    eventhub_amqp: [
      azure('Azure Event Hubs (AMQP)', 'amqp', ['auth']),
      azure('Azure Event Hubs (AMQP) checkpoints', 'blob', ['checkpointing', 'blobStore']),
    ],
  },
  collector: {
    s3: [aws('S3 Collector', true, ['collector', 'conf'])],
    azure_blob: [azure('Azure Blob Collector', 'blob', ['collector', 'conf'])],
  },
  destination: {
    s3: [aws('Amazon S3', true)],
    dl_s3: [aws('Amazon S3 data lake', true)],
    security_lake: [aws('Amazon Security Lake', false)],
    azure_blob: [azure('Azure Blob Storage', 'blob')],
    azure_eventhub: [azure('Azure Event Hubs', 'sasl', ['sasl'])],
  },
} satisfies Record<ItemKind, Record<string, CoveredType[]>>;

/** Cribl's IDs of the covered types of one kind, e.g. `azure_blob`. */
export type CoveredTypeId<K extends ItemKind> = keyof (typeof COVERED)[K] & string;

const COVERED_TYPES: Record<ItemKind, Record<string, CoveredType[]>> = COVERED;

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fieldsAt(config: Fields, path: string[]): Fields {
  let fields: Fields = config;
  for (const name of path) {
    const next = fields[name];
    if (!isFields(next)) return {};
    fields = next;
  }
  return fields;
}

function withFieldsAt(config: Fields, path: string[], changes: Fields): Fields {
  if (path.length === 0) return { ...config, ...changes };
  const [name, ...rest] = path;
  const inner = config[name];
  return { ...config, [name]: withFieldsAt(isFields(inner) ? inner : {}, rest, changes) };
}

/** Cribl's ID of the item's type. */
export function typeIdOf(kind: ItemKind, config: ItemConfig): string {
  // Every Collector has the type `collection`; what it collects from is one level down.
  return kind === 'collector' ? str(fieldsAt(config, ['collector']).type) : config.type;
}

/** The credentials this app knows the item's type to use. Empty when the type is not covered. */
export function coveredTypes(kind: ItemKind, config: ItemConfig): CoveredType[] {
  const typeId = typeIdOf(kind, config);
  return Object.hasOwn(COVERED_TYPES[kind], typeId) ? COVERED_TYPES[kind][typeId] : [];
}

/** Which credential something uses, in terms that are safe to show. */
export type Identity = {
  /** The same for everything known to use the same credential. */
  id: string;
  /** Access key, "namespace / policy", storage account, or application (client) ID. Empty when none is set. */
  name: string;
  /** Connection strings only: the Event Hubs namespace or storage account, or '' when not known. */
  scope: string;
  /** False for a connection string this app can't read, so which key it holds is unknown. */
  known: boolean;
};

export function awsIdentity(accessKey: string): Identity {
  return { id: `aws:${accessKey}`, name: accessKey, scope: '', known: true };
}

/**
 * A connection string that can't be read: Cribl never returns the value of a text secret. `within`
 * is what it is stored in, so two unreadable ones are never taken to be the same.
 */
export function unreadConnection(kind: ConnectionKind, scope: string, within: string): Identity {
  const unknown = kind === 'eventhub' ? 'policy unknown' : 'key unknown';
  return {
    id: `${kind}:?${within}`,
    name: scope ? `${scope} / ${unknown}` : kind === 'eventhub' ? 'Namespace unknown' : 'Storage account unknown',
    scope,
    known: false,
  };
}

/** The namespace's own name: "logs" for `logs.servicebus.windows.net`. */
function namespaceOf(host: string): string {
  return host.trim().toLowerCase().replace(/\.servicebus\..*$/, '');
}

/** The namespace a Source or Destination connects to, or '' when its brokers don't name just one. */
function brokerNamespace(brokers: unknown): string {
  if (!Array.isArray(brokers)) return '';
  const names = new Set(brokers.map((broker) => namespaceOf(str(broker).replace(/:\d+$/, ''))));
  return names.size === 1 ? [...names][0] : '';
}

type ConnectionString = {
  identity: Identity;
  /** The one event hub an Event Hubs connection string is limited to, or ''. */
  hub: string;
  secretPart: string;
};

/** Reads a connection string. `undefined` when it lacks what it connects to or the key. */
export function readConnectionString(kind: ConnectionKind, text: string): ConnectionString | undefined {
  const parts = new Map<string, string>();
  for (const part of text.split(';')) {
    // Only the first `=` separates: keys and signatures contain more of them.
    const at = part.indexOf('=');
    if (at > 0) parts.set(part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim());
  }
  const read = (name: string) => parts.get(name) ?? '';
  const identify = (scope: string, rest: string[]): Identity => {
    const name = [scope, ...rest].filter(Boolean).join(' / ');
    return { id: `${kind}:${name}`, name, scope, known: true };
  };

  if (kind === 'eventhub') {
    const host = /^sb:\/\/([^/:]+)/i.exec(read('endpoint'))?.[1] ?? '';
    const policy = read('sharedaccesskeyname');
    const secretPart = read('sharedaccesskey');
    if (!host || !policy || !secretPart) return undefined;
    // A policy can belong to one event hub rather than the namespace, and two hubs can each have a
    // policy of the same name, so the hub is part of which credential this is.
    const hub = read('entitypath');
    return { identity: identify(namespaceOf(host), [policy, hub]), hub, secretPart };
  }

  // With a shared access signature, the account may be named by its endpoints only.
  const host = /^https?:\/\/([^./:]+)/i.exec(read('blobendpoint') || read('queueendpoint'))?.[1] ?? '';
  const account = (read('accountname') || host).toLowerCase();
  const accountKey = read('accountkey');
  const secretPart = accountKey || read('sharedaccesssignature');
  if (!account || !secretPart) return undefined;
  return { identity: identify(account, accountKey ? [] : ['shared access signature']), hub: '', secretPart };
}

/** One credential that a Source, Collector or Destination is set up to use. */
export type Holding = {
  kind: CredentialKind;
  /** `manual`: in its own configuration. `secret`: in a stored secret. `none`: nothing to replace. */
  method: 'manual' | 'secret' | 'none';
  /** What to call the method when it is `none`, e.g. "Auto". */
  methodLabel: string;
  /** The stored secret it points to; empty unless the method is `secret`. */
  secretId: string;
  /** Why this app leaves a Manual credential alone, or '' when it can change it. */
  lock: string;
  /** Which credential it is. `undefined` when only the secret it is stored in can tell. */
  identity: Identity | undefined;
  /** Event Hubs connection strings only: the namespace it connects to, or ''. */
  scope: string;
  /**
   * The secret part of a Manual credential. Only compared with others while loading, to tell a
   * policy's primary key from its secondary: never put it in anything that outlives the load.
   */
  secretPart: string;
};

const NOTHING = { secretId: '', lock: '', identity: undefined, scope: '', secretPart: '' };

function none(kind: CredentialKind, methodLabel: string): Holding {
  return { ...NOTHING, kind, method: 'none', methodLabel };
}

function inSecret(kind: CredentialKind, secretId: unknown, more: Partial<Holding> = {}): Holding {
  return { ...NOTHING, kind, method: 'secret', methodLabel: 'Secret', secretId: str(secretId), ...more };
}

function manual(kind: CredentialKind, more: Partial<Holding>): Holding {
  return { ...NOTHING, kind, method: 'manual', methodLabel: 'Manual', ...more };
}

function readAws(type: CoveredType, fields: Fields): Holding {
  // Saved without the field, everything that uses AWS defaults to Auto.
  const method = str(fields.awsAuthenticationMethod) || 'auto';
  if (method === 'secret') return inSecret('aws', fields.awsSecret);
  if (method !== 'manual') return none('aws', method === 'auto' ? 'Auto' : method);
  // Cribl replaces a field bound to a variable with the variable's value when it runs.
  if (str(fields.__template_awsApiKey) || str(fields.__template_awsSecretKey)) {
    return manual('aws', { lock: 'key bound to a variable' });
  }
  const stored = str(fields.awsApiKey);
  if (!type.expression) return manual('aws', { identity: awsIdentity(stored) });
  // An expression reads the key from somewhere else, such as a secret or an environment variable.
  const key = readStoredKey(stored);
  return key.kind === 'expression'
    ? manual('aws', { lock: 'key set by an expression' })
    : manual('aws', { identity: awsIdentity(key.value) });
}

/** A connection string typed into the item itself, in the field `name`. */
function readConnection(kind: ConnectionKind, fields: Fields, name: string, scope: string, place: string): Holding {
  if (str(fields[`__template_${name}`])) return manual(kind, { lock: 'connection string bound to a variable' });
  const read = readConnectionString(kind, str(fields[name]));
  return read
    ? manual(kind, { identity: read.identity, scope: read.identity.scope, secretPart: read.secretPart })
    : manual(kind, { identity: unreadConnection(kind, scope, place), scope });
}

/** The client secret of an Entra ID application. Its tenant and client ID are never secret. */
function readClient(fields: Fields, method: string): Holding {
  // Without its client ID there is no telling whose client secret this is.
  if (str(fields.__template_clientId) || str(fields.__template_tenantId)) {
    return none('client', 'Client ID bound to a variable');
  }
  const name = str(fields.clientId);
  const identity = { id: `client:${str(fields.tenantId)}/${name}`.toLowerCase(), name, scope: '', known: true };
  if (method === 'secret') return inSecret('client', fields.clientTextSecret, { identity });
  if (method === 'manual') return manual('client', { identity, secretPart: str(fields.clientSecret) });
  return none('client', method === 'certificate' ? 'Certificate' : method);
}

function readEventHubs(type: CoveredType, fields: Fields, config: ItemConfig, place: string): Holding {
  const amqp = type.fields === 'amqp';
  if (!amqp && (fields.disabled === true || Object.keys(fields).length === 0)) return none('eventhub', 'None');
  if (str(fields.__template_mechanism)) return none('eventhub', 'Mechanism bound to a variable');
  if (str(fields.mechanism) === (amqp ? 'oauth-bearer' : 'oauthbearer')) {
    return readClient(fields, str(fields.clientSecretAuthType) || (amqp ? 'secret' : 'manual'));
  }
  const scope = brokerNamespace(config.brokers);
  // The AMQP Source takes a connection string from a secret only.
  if (amqp || str(fields.authType) === 'secret') return inSecret('eventhub', fields.textSecret, { scope });
  return readConnection('eventhub', fields, 'password', scope, place);
}

const BLOB_METHODS: Record<string, string> = {
  clientCert: 'Certificate',
  clientAssertion: 'Client assertion',
  clientAssertion_rpc: 'Client assertion',
};

function readBlob(fields: Fields, place: string): Holding {
  const method = str(fields.authType) || 'manual';
  if (method === 'secret') return inSecret('storage', fields.textSecret);
  if (method === 'clientSecret') return readClient(fields, 'secret');
  if (method !== 'manual') return none('storage', BLOB_METHODS[method] ?? method);
  // Left blank, Cribl reads the worker's AZURE_STORAGE_CONNECTION_STRING.
  const isBlank = !str(fields.connectionString) && !str(fields.__template_connectionString);
  return isBlank
    ? none('storage', 'Manual (set by an environment variable)')
    : readConnection('storage', fields, 'connectionString', '', place);
}

/** `place` names the item, uniquely: it tells apart connection strings that can't be read. */
export function readHolding(type: CoveredType, config: ItemConfig, place: string): Holding {
  const fields = fieldsAt(config, type.at);
  if (type.fields === 'aws') return readAws(type, fields);
  if (type.fields === 'blob') return readBlob(fields, place);
  return readEventHubs(type, fields, config, place);
}

/** The configuration with a new Manual credential in it. Nothing else changes. */
export function withCredential(type: CoveredType, config: ItemConfig, credential: NewCredential): ItemConfig {
  const write = (key: string) => (type.expression ? toStoredKey(key) : key);
  let changes: Fields;
  if (credential.kind === 'aws') {
    changes = { awsApiKey: write(credential.accessKey), awsSecretKey: write(credential.secretKey) };
  } else if (credential.kind === 'client') {
    changes = { clientSecret: credential.clientSecret };
  } else {
    changes = { [credential.kind === 'storage' ? 'connectionString' : 'password']: credential.connectionString };
  }
  return withFieldsAt(config, type.at, changes) as ItemConfig;
}

/** The secret with a new credential in it. A secret holds the key itself, so it is never quoted. */
export function secretWithCredential(secret: SecretConfig, credential: NewCredential): SecretConfig {
  if (credential.kind === 'aws') {
    return { ...secret, apiKey: credential.accessKey, secretKey: credential.secretKey };
  }
  return { ...secret, value: credential.kind === 'client' ? credential.clientSecret : credential.connectionString };
}

/** Bucket, queue and container are JavaScript expressions; show a plain quoted constant without its quotes. */
function displayExpression(expression: string): string {
  const literal = /^(['"`])([^'"`$]*)\1$/.exec(expression.trim());
  return literal ? literal[2] : expression;
}

/** Where it reads from or writes to: a queue, a bucket, a container, or event hubs. */
export function locationOf(type: CoveredType, config: ItemConfig): string {
  if (type.fields === 'amqp') return str(config.eventHubName);
  if (type.fields === 'sasl') {
    return Array.isArray(config.topics) ? config.topics.map(str).filter(Boolean).join(', ') : str(config.topic);
  }
  const fields = fieldsAt(config, type.at);
  return displayExpression(str(fields.queueName) || str(fields.bucket) || str(fields.containerName));
}

/** The AWS region it is set to, or ''. */
export function regionOf(type: CoveredType, config: ItemConfig): string {
  return type.fields === 'aws' ? str(fieldsAt(config, type.at).region) : '';
}

/**
 * The IDs of the stored secrets a configuration refers to, of any type: fields that name a secret
 * (`awsSecret`, `textSecret`, …) and `C.Secret('…')` in an expression.
 */
export function secretsReferredTo(config: ItemConfig): Set<string> {
  const ids = new Set<string>();
  const visit = (value: unknown, name: string) => {
    if (typeof value === 'string') {
      // `clientSecret` holds a secret value, not an ID. Other types have such fields too, so use the
      // result only to look up known secret IDs: never show or keep it.
      if (value && /secret$/i.test(name) && name !== 'clientSecret') ids.add(value);
      for (const match of value.matchAll(/\bC\.Secret\(\s*(['"`])(.+?)\1/g)) ids.add(match[2]);
    } else if (Array.isArray(value)) {
      for (const item of value) visit(item, name);
    } else if (isFields(value)) {
      for (const [key, inner] of Object.entries(value)) visit(inner, key);
    }
  };
  visit(config, '');
  return ids;
}

/** What a user typed: the credential it makes, or what is wrong with each field. */
export type Entry = {
  credential?: NewCredential;
  accessKeyError?: string;
  secretError?: string;
};

const GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** `secret` is the secret key, the connection string or the client secret. `accessKey` is for AWS only. */
export function readEntry(kind: CredentialKind, accessKey: string, secret: string): Entry {
  const value = enteredKey(secret);
  if (kind === 'aws') {
    const key = enteredKey(accessKey);
    if (key && value) return { credential: { kind, accessKey: key, secretKey: value } };
    return {
      accessKeyError: key ? undefined : 'Enter the new access key.',
      secretError: value ? undefined : 'Enter the new secret key.',
    };
  }
  if (kind !== 'client') {
    if (!value) return { secretError: 'Enter the new connection string.' };
    if (!readConnectionString(kind, value)) {
      const needs =
        kind === 'eventhub'
          ? 'an Endpoint, a SharedAccessKeyName and a SharedAccessKey'
          : 'an AccountName and an AccountKey, or an endpoint and a SharedAccessSignature';
      return { secretError: `This is not a complete connection string. It needs ${needs}.` };
    }
    return { credential: { kind, connectionString: value } };
  }
  if (!value) return { secretError: 'Enter the new client secret.' };
  // Azure shows both side by side, and the ID is the one that stays visible.
  if (GUID.test(value)) return { secretError: "This looks like the secret's ID. Enter its Value instead." };
  return { credential: { kind, clientSecret: value } };
}
