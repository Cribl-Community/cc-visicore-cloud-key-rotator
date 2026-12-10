import { useMemo, useState } from 'react';
import {
  Alert,
  Breadcrumb,
  Breadcrumbs,
  Button,
  PageHeader,
  PasswordField,
  Progress,
  Step,
  Stepper,
  Table,
  Text,
  TextField,
  defineColumns,
  type TableProps,
} from '@capra/core';
import { DeployBody } from '../components/DeployBody';
import { useDeploy } from '../components/useDeploy';
import {
  KINDS,
  KIND_LABELS,
  describeTargets,
  describeUsers,
  groupBy,
  planUpdate,
  updateCredentials,
  type DeployResult,
  type KeyGroup,
  type SavedFiles,
  type SecretInfo,
  type UpdateResult,
  type UpdateTarget,
} from '../lib/destinations';
import { enteredKey } from '../lib/keyValue';
import { listOf, plural } from '../lib/text';

const STEPS = ['Choose where', 'Enter the new key', 'Review and update', 'Deploy'] as const;

/** One thing that can get the new key, as a row of the "Choose where" table. */
type ScopeItem = { id: string; name: string; kind: string; groupId: string; details: string };
type FailureItem = { id: string; item: string; groupId: string; message: string };

type ScopeSelection = NonNullable<TableProps<ScopeItem>['selectedKeys']>;

const scopeColumns = defineColumns<ScopeItem>([
  { id: 'name', label: 'Name' },
  { id: 'kind', label: 'Kind' },
  { id: 'groupId', label: 'Worker Group' },
  { id: 'details', label: 'Details' },
]);

const failureColumns = defineColumns<FailureItem>([
  { id: 'item', label: 'Not updated' },
  { id: 'groupId', label: 'Worker Group' },
  { id: 'message', label: 'Error' },
]);

/** Everything that takes its keys from the secret, so the full reach of the change is on screen. */
function secretUsers(target: UpdateTarget): string {
  const users = describeUsers(target.usedBy);
  return target.usersComplete ? users : `${users}. Collectors that use it could not be listed`;
}

/** Sources first, then Destinations, then secrets: the order every list of targets uses. */
const KIND_ORDER: UpdateTarget['kind'][] = [...KINDS, 'secret'];

function kindLabel(kind: UpdateTarget['kind']): string {
  return kind === 'secret' ? 'Secret' : KIND_LABELS[kind];
}

function toScopeItem(target: UpdateTarget): ScopeItem {
  if (target.kind === 'secret') {
    return {
      id: target.key,
      name: target.name,
      kind: kindLabel(target.kind),
      groupId: target.groupId,
      details: `Used by ${secretUsers(target)}`,
    };
  }
  const [row] = target.rows;
  return {
    id: target.key,
    name: target.name,
    kind: kindLabel(target.kind),
    groupId: target.groupId,
    details: [row.type, row.location, row.region].filter(Boolean).join(' · '),
  };
}

/** What will be written, grouped by Worker Group. Shown in full before anything is changed. */
function TargetList({ targets }: { targets: UpdateTarget[] }) {
  return (
    <div className="target-list" role="list" aria-label="What will be updated">
      {[...groupBy(targets, (target) => target.groupId)].map(([groupId, groupTargets]) => {
        const secrets = groupTargets.filter((target) => target.kind === 'secret');
        return (
          <div className="target-group" role="listitem" key={groupId}>
            <Text variant="body-sm-semibold">{groupId}</Text>
            {KINDS.map((kind) => {
              const names = groupTargets.filter((target) => target.kind === kind).map((target) => target.name);
              return (
                names.length > 0 && (
                  <Text variant="body-sm-normal" color="subtle" key={kind}>
                    {KIND_LABELS[kind]}
                    {names.length === 1 ? '' : 's'}: {names.sort((a, b) => a.localeCompare(b)).join(', ')}
                  </Text>
                )
              );
            })}
            {secrets.map((target) => (
              <Text variant="body-sm-normal" color="subtle" key={target.key}>
                Secret {target.name}, used by {secretUsers(target)}
              </Text>
            ))}
          </div>
        );
      })}
    </div>
  );
}

type LayoutProps = {
  /** Index into STEPS of the step on screen. */
  step: number;
  /** True once the last step has finished, so every step shows as complete. */
  finished?: boolean;
  intro: string;
  onExit: () => void;
  children: React.ReactNode;
  /** Buttons on the leading edge: going back. */
  footerStart?: React.ReactNode;
  /** Buttons on the trailing edge: cancelling and moving on. */
  footerEnd?: React.ReactNode;
};

/** Page shell shared by every step: header, stepper, the step's heading, and the button bar. */
function FlowLayout({ step, finished, intro, onExit, children, footerStart, footerEnd }: LayoutProps) {
  return (
    <main className="page">
      <PageHeader
        breadcrumbs={
          <Breadcrumbs>
            <Breadcrumb onPress={onExit}>Access keys</Breadcrumb>
            <Breadcrumb>Rotate key</Breadcrumb>
          </Breadcrumbs>
        }
      />
      <div className="page-content">
        <div className="span-12">
          <Stepper aria-label="Rotate key">
            {STEPS.map((title, index) => (
              <Step
                key={title}
                title={title}
                variant={finished || index < step ? 'complete' : index === step ? 'current' : 'waiting'}
              />
            ))}
          </Stepper>
        </div>
        <div className="span-12 step-heading">
          <Text as="h2" variant="heading-sm">
            {STEPS[step]}
          </Text>
          <Text as="p" color="subtle">
            {intro}
          </Text>
        </div>
        {children}
      </div>
      {(footerStart || footerEnd) && (
        <div className="page-footer">
          <div className="toolbar-row">{footerStart}</div>
          <div className="toolbar-row">{footerEnd}</div>
        </div>
      )}
    </main>
  );
}

type DeployStepProps = {
  /** The Worker Groups whose keys were just saved, each with the files the keys were saved to. */
  savedFiles: SavedFiles;
  onSettled: (results: DeployResult[]) => void;
  onExit: () => void;
};

/** Last step: commit and deploy the Worker Groups whose keys were just saved. */
function DeployStep({ savedFiles, onSettled, onExit }: DeployStepProps) {
  const run = useDeploy(savedFiles, onSettled);
  const phase = run.phase.name;
  const allDeployed = run.phase.name === 'done' && run.phase.results.every((r) => r.outcome === 'deployed');
  const hasFailures = run.failedGroupIds.length > 0;
  const intro =
    phase === 'confirm'
      ? 'The new key is saved in Cribl. Workers keep using the old key until each Worker Group is committed and deployed.'
      : phase === 'running'
        ? 'Working on the Worker Groups. Keep this window open.'
        : allDeployed
          ? 'The rotation is complete. The old key can be retired once the workers have loaded the new configuration.'
          : hasFailures
            ? 'Some Worker Groups failed. Retry them here, or deploy them later from the list of access keys.'
            : 'Some Worker Groups are not deployed yet. Deploy them later from the list of access keys, or from Cribl.';

  return (
    <FlowLayout
      step={3}
      finished={allDeployed}
      intro={intro}
      onExit={onExit}
      footerEnd={
        phase === 'confirm' ? (
          <>
            <Button onClick={onExit}>Finish without deploying</Button>
            <Button variant="primary" disabled={run.startLabel === ''} onClick={run.start}>
              {run.startLabel || 'Commit & deploy'}
            </Button>
          </>
        ) : phase === 'done' ? (
          <>
            <Button variant={hasFailures ? 'secondary' : 'primary'} onClick={onExit}>
              Done
            </Button>
            {hasFailures && (
              <Button variant="primary" onClick={run.retryFailed}>
                Retry failed
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      <div className="span-12 modal-stack">
        <DeployBody run={run} />
      </div>
    </FlowLayout>
  );
}

type UpdatePhase =
  | { name: 'idle' }
  | { name: 'running'; done: number; total: number }
  | { name: 'done'; results: UpdateResult[] };

type Props = {
  /** The access key being replaced and everything that uses it. Read once, when the flow opens. */
  keyGroup: KeyGroup;
  secrets: SecretInfo[];
  /** Called after each update run, while the results are still on screen. */
  onUpdated: (results: UpdateResult[]) => void;
  onDeploySettled: (results: DeployResult[]) => void;
  /** Per Worker Group, the files this session saved new keys to and has not seen committed. */
  savedFiles: SavedFiles;
  /** Leave the flow and go back to the list of access keys. */
  onExit: () => void;
};

/** Guided replacement of one access key: choose where, enter the new key, review and update, deploy. */
export function RotateFlow({ keyGroup, secrets, onUpdated, onDeploySettled, savedFiles, onExit }: Props) {
  const [targets] = useState(() => planUpdate(keyGroup.rows, secrets));
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState(() => new Set(targets.map((target) => target.key)));
  const [accessKey, setAccessKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [update, setUpdate] = useState<UpdatePhase>({ name: 'idle' });

  const rank = useMemo(
    () => new Map(targets.map((target) => [target.key, KIND_ORDER.indexOf(target.kind)])),
    [targets],
  );
  const scopeItems = useMemo(
    () =>
      targets
        .map(toScopeItem)
        .sort(
          (a, b) =>
            a.groupId.localeCompare(b.groupId) || rank.get(a.id)! - rank.get(b.id)! || a.name.localeCompare(b.name),
        ),
    [targets, rank],
  );
  const chosen = useMemo(() => targets.filter((target) => selected.has(target.key)), [targets, selected]);
  const what = describeTargets(chosen);
  const hasSecrets = chosen.some((target) => target.kind === 'secret');
  const oldKey = keyGroup.accessKey || 'the current key';

  // What is saved is the key itself. Quotes typed around it are dropped here, and added back where
  // Cribl needs them when the key is written.
  const newAccessKey = enteredKey(accessKey);
  const newSecretKey = enteredKey(secretKey);
  const accessKeyMissing = newAccessKey === '';
  const secretKeyMissing = newSecretKey === '';

  const onSelectionChange = (keys: ScopeSelection) => {
    setSelected(keys === 'all' ? new Set(targets.map((target) => target.key)) : new Set([...keys].map(String)));
  };

  const runUpdate = async (toUpdate: UpdateTarget[], earlier: UpdateResult[]) => {
    setUpdate({ name: 'running', done: 0, total: toUpdate.length });
    const results = await updateCredentials(
      toUpdate,
      { accessKey: newAccessKey, secretKey: newSecretKey },
      (done) => setUpdate({ name: 'running', done, total: toUpdate.length }),
    );
    // A retry replaces the earlier result of each target it ran again.
    const rerun = new Set(results.map((result) => result.target.key));
    setUpdate({ name: 'done', results: [...earlier.filter((r) => !rerun.has(r.target.key)), ...results] });
    onUpdated(results);
  };

  /** The keys are no longer needed once the user moves past the update. */
  const forgetKeys = () => {
    setAccessKey('');
    setSecretKey('');
  };

  if (step === 0) {
    return (
      <FlowLayout
        step={0}
        intro={`${keyGroup.accessKey ? `Access key ${keyGroup.accessKey}` : 'This key'} is used in ${plural(keyGroup.groupIds.length, 'Worker Group')}. Everything is selected. Untick anything that should keep the old key.`}
        onExit={onExit}
        footerEnd={
          <>
            <Button onClick={onExit}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => {
                if (chosen.length === 0) setShowErrors(true);
                else {
                  setShowErrors(false);
                  setStep(1);
                }
              }}
            >
              Next
            </Button>
          </>
        }
      >
        {showErrors && chosen.length === 0 && (
          <div className="span-12">
            <Alert appearance="danger">Select at least one row to continue.</Alert>
          </div>
        )}
        <div className="span-12 table-module">
          <Text color="subtle">
            {chosen.length} of {targets.length} selected
          </Text>
          <div className="table-scroll">
            <Table
              aria-label="Where to replace the key"
              columns={scopeColumns}
              visibleColumns={['name', 'kind', 'groupId', 'details']}
              items={scopeItems}
              selectionMode="multiple"
              selectedKeys={selected}
              onSelectionChange={onSelectionChange}
            />
          </div>
        </div>
      </FlowLayout>
    );
  }

  if (step === 1) {
    return (
      <FlowLayout
        step={1}
        intro={`Enter the key pair that replaces ${oldKey}. Nothing is changed until you confirm on the next step.`}
        onExit={onExit}
        footerStart={<Button onClick={() => setStep(0)}>Previous</Button>}
        footerEnd={
          <>
            <Button onClick={onExit}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => {
                if (accessKeyMissing || secretKeyMissing) setShowErrors(true);
                else {
                  setShowErrors(false);
                  setStep(2);
                }
              }}
            >
              Next
            </Button>
          </>
        }
      >
        <div className="span-6 modal-stack">
          <TextField
            label="New access key"
            required
            autoComplete="off"
            spellCheck={false}
            value={accessKey}
            onChange={setAccessKey}
            appearance={showErrors && accessKeyMissing ? 'danger' : 'default'}
            helperText={showErrors && accessKeyMissing ? 'Enter the new access key.' : undefined}
          />
          <PasswordField
            label="New secret key"
            required
            autoComplete="new-password"
            spellCheck={false}
            value={secretKey}
            onChange={setSecretKey}
            appearance={showErrors && secretKeyMissing ? 'danger' : 'default'}
            helperText={
              showErrors && secretKeyMissing
                ? 'Enter the new secret key.'
                : 'No quotes needed. Sent only to Cribl; this app does not keep it.'
            }
          />
        </div>
      </FlowLayout>
    );
  }

  if (step === 3 && update.name === 'done') {
    const changedGroups = [...new Set(update.results.filter((r) => r.ok).map((r) => r.target.groupId))].sort();
    const changed = Object.fromEntries(changedGroups.map((groupId) => [groupId, savedFiles[groupId] ?? []]));
    return <DeployStep savedFiles={changed} onSettled={onDeploySettled} onExit={onExit} />;
  }

  // Step 2: the confirmation, then the progress and result of the update itself.
  if (update.name === 'idle') {
    return (
      <FlowLayout
        step={2}
        intro="Check what is about to change. This is the last step before the keys are overwritten."
        onExit={onExit}
        footerStart={<Button onClick={() => setStep(1)}>Previous</Button>}
        footerEnd={
          <>
            <Button onClick={onExit}>Cancel</Button>
            <Button variant="primary" onClick={() => void runUpdate(chosen, [])}>
              {`Update ${what}`}
            </Button>
          </>
        }
      >
        <div className="span-8 modal-stack">
          <div className="target-list">
            <div className="target-group">
              <Text variant="body-sm-normal" color="subtle">
                Current access key
              </Text>
              <Text variant="code">{keyGroup.accessKey || 'Not set'}</Text>
            </div>
            <div className="target-group">
              <Text variant="body-sm-normal" color="subtle">
                New access key
              </Text>
              <Text variant="code">{newAccessKey}</Text>
            </div>
            <div className="target-group">
              <Text variant="body-sm-normal" color="subtle">
                New secret key
              </Text>
              <Text>Entered, hidden</Text>
            </div>
          </div>
          <Text as="p">
            The new key pair will be saved to {what} in {plural(new Set(chosen.map((t) => t.groupId)).size, 'Worker Group')}:
          </Text>
          <TargetList targets={chosen} />
          <Alert appearance="warning" title="This overwrites the current keys">
            {hasSecrets
              ? 'Everything listed above gets the new access key and secret key. A secret passes its new keys to everything that uses it, selected or not. '
              : 'Everything listed above gets the new access key and secret key. '}
            The keys in use now are replaced and can't be restored from this app.
          </Alert>
        </div>
      </FlowLayout>
    );
  }

  if (update.name === 'running') {
    return (
      <FlowLayout step={2} intro="Saving the new key pair. Keep this window open." onExit={onExit}>
        <div className="span-8 modal-stack">
          <Text as="p">
            {update.done} of {update.total} done.
          </Text>
          <Progress value={(update.done / update.total) * 100} aria-label="Saving the new keys" />
        </div>
      </FlowLayout>
    );
  }

  const updated = update.results.filter((result) => result.ok).map((result) => result.target);
  const failed = update.results.filter((result) => !result.ok);
  const failedTargets = failed.map((result) => result.target);
  const changedGroups = [...new Set(updated.map((target) => target.groupId))].sort();
  const failureItems: FailureItem[] = failed.map((result) => ({
    id: result.target.key,
    item: `${kindLabel(result.target.kind)} ${result.target.name}`,
    groupId: result.target.groupId,
    message: result.message,
  }));

  return (
    <FlowLayout
      step={2}
      intro={
        failed.length === 0
          ? 'The new key pair is saved. One step is left: deploying it to the workers.'
          : 'Some updates failed. Retry them here, or continue with what was saved.'
      }
      onExit={onExit}
      footerEnd={
        <>
          <Button
            onClick={() => {
              forgetKeys();
              onExit();
            }}
          >
            {updated.length > 0 ? 'Finish without deploying' : 'Back to access keys'}
          </Button>
          {updated.length > 0 && (
            <Button
              variant={failed.length > 0 ? 'secondary' : 'primary'}
              onClick={() => {
                forgetKeys();
                setStep(3);
              }}
            >
              Continue to deploy
            </Button>
          )}
          {failed.length > 0 && (
            <Button variant="primary" onClick={() => void runUpdate(failedTargets, update.results)}>
              Retry failed
            </Button>
          )}
        </>
      }
    >
      <div className="span-8 modal-stack">
        {failed.length === 0 ? (
          <Alert appearance="success" title={`Updated ${describeTargets(updated)}`}>
            The new keys are saved in {plural(changedGroups.length, 'Worker Group')}.
          </Alert>
        ) : updated.length === 0 ? (
          <Alert appearance="danger" title="Nothing was updated">
            Every update failed. Nothing was changed.
          </Alert>
        ) : (
          <Alert appearance="warning" title={`Updated ${describeTargets(updated)}`}>
            {describeTargets(failedTargets)} failed and still {failed.length === 1 ? 'has' : 'have'} the old
            keys.
          </Alert>
        )}
        {failureItems.length > 0 && (
          <Table
            aria-label="Failed updates"
            density="compact"
            columns={failureColumns}
            visibleColumns={['item', 'groupId', 'message']}
            items={failureItems}
          />
        )}
        {updated.length > 0 && (
          <Text as="p">
            Workers keep using the old keys until {listOf(changedGroups)}{' '}
            {changedGroups.length === 1 ? 'is' : 'are'} committed and deployed.
          </Text>
        )}
      </div>
    </FlowLayout>
  );
}
