import { useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Collapse,
  Pill,
  Progress,
  Spinner,
  Table,
  Text,
  TextField,
  ToggleButtonGroup,
  defineColumns,
} from '@capra/core';
import {
  type ChangedFile,
  type DeployAction,
  type DeployResult,
  type GroupChanges,
  type WaitingCommit,
} from '../lib/destinations';
import { listOf, plural } from '../lib/text';
import { type DeployRun } from './useDeploy';

type ResultRow = { id: string; outcome: DeployResult['outcome']; message: string };
type CommitRow = { id: string; hash: string; message: string; author: string; date: string };

const OUTCOME_PILL = {
  deployed: { label: 'Deployed', appearance: 'success' },
  committed: { label: 'Committed', appearance: 'info' },
  skipped: { label: 'Skipped', appearance: 'warning' },
  failed: { label: 'Failed', appearance: 'danger' },
} as const;

type ActionItem = { key: DeployAction; text: string };

const ACTION_ITEMS: ActionItem[] = [
  { key: 'deploy', text: 'Commit & deploy' },
  { key: 'commit', text: 'Commit only' },
  { key: 'skip', text: 'Skip' },
];

/** With no file ticked, the only choice is whether to deploy what is already committed. */
const DEPLOY_ONLY_ITEMS: ActionItem[] = [
  { key: 'deploy', text: 'Deploy' },
  { key: 'skip', text: 'Skip' },
];

const resultColumns = defineColumns<ResultRow>([
  { id: 'id', label: 'Worker Group' },
  {
    id: 'outcome',
    label: 'Result',
    render(outcome) {
      const pill = OUTCOME_PILL[outcome];
      return (
        <Pill appearance={pill.appearance} variant="muted">
          {pill.label}
        </Pill>
      );
    },
  },
  { id: 'message', label: 'Details' },
]);

const commitColumns = defineColumns<CommitRow>([
  { id: 'hash', label: 'Commit', render: (hash) => <Text variant="code">{hash}</Text> },
  { id: 'message', label: 'Message' },
  { id: 'author', label: 'Author' },
  { id: 'date', label: 'Date' },
]);

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function toCommitRow(commit: WaitingCommit): CommitRow {
  return {
    id: commit.hash,
    hash: commit.hash.slice(0, 8),
    message: commit.message,
    author: commit.author,
    date: formatDate(commit.date),
  };
}

type FileSelection = {
  /** The ticked files of this Worker Group. */
  selected: string[];
  onSelect: (paths: string[], selected: boolean) => void;
};

/** A file's path without the Worker Group's own folder, which the panel's title already names. */
function shortPath(path: string, groupId: string): string {
  const prefix = `groups/${groupId}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/** One uncommitted file: whether to commit it, its size, and its diff on request. */
function ChangedFileRow({ file, groupId, selected, onSelect }: { file: ChangedFile; groupId: string } & FileSelection) {
  const [showDiff, setShowDiff] = useState(false);
  return (
    <div className="section">
      <div className="file-row">
        <Checkbox checked={selected.includes(file.path)} onChange={(event) => onSelect([file.path], event.target.checked)}>
          <Text variant="code">{shortPath(file.path, groupId)}</Text>
        </Checkbox>
        {file.noDiffReason === '' ? (
          <>
            <Text variant="body-sm-normal" color="subtle">
              +{file.added} −{file.deleted}
            </Text>
            <Button size="sm" variant="tertiary" onClick={() => setShowDiff((shown) => !shown)}>
              {showDiff ? 'Hide diff' : 'View diff'}
            </Button>
          </>
        ) : (
          <Text variant="body-sm-normal" color="subtle">
            {file.noDiffReason}
          </Text>
        )}
      </div>
      {showDiff && (
        <div className="diff" role="group" aria-label={`Uncommitted changes in ${file.path}`}>
          {file.lines.map((line, index) => (
            // A diff is a fixed list of lines; its order is its identity.
            // oxlint-disable-next-line react/no-array-index-key
            <div className={`diff-line diff-${line.type}`} key={index}>
              <Text variant="code">{line.type === 'hunk' ? '⋯' : line.content || ' '}</Text>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The uncommitted files of one Worker Group, each with a tick for whether to commit it. */
function FilesSection({ changes, selected, onSelect }: { changes: GroupChanges } & FileSelection) {
  const { files, groupId } = changes;
  const ticked = files.filter((file) => selected.includes(file.path));
  const keysLeftOut = files.some((file) => file.savedHere && !selected.includes(file.path));
  return (
    <div className="section">
      <Text variant="body-md-semibold">Files to commit</Text>
      {changes.changesError !== '' ? (
        <Text color="warning">Couldn't read the uncommitted files: {changes.changesError}</Text>
      ) : files.length === 0 ? (
        <Text color="subtle">Nothing to commit.</Text>
      ) : (
        <>
          {files.length > 3 && (
            <Checkbox
              checked={ticked.length === files.length}
              indeterminate={ticked.length > 0 && ticked.length < files.length}
              onChange={(event) =>
                onSelect(
                  files.map((file) => file.path),
                  event.target.checked,
                )
              }
            >
              All {files.length} files
            </Checkbox>
          )}
          {files.map((file) => (
            <ChangedFileRow file={file} groupId={groupId} selected={selected} onSelect={onSelect} key={file.path} />
          ))}
          {keysLeftOut ? (
            <Text color="warning">The file with the new keys isn't ticked, so workers keep the old keys.</Text>
          ) : (
            files.some((file) => !file.savedHere) && (
              <Text variant="body-sm-normal" color="subtle">
                {files.some((file) => file.savedHere)
                  ? 'Only the files with the new keys are ticked. The rest stay uncommitted unless you tick them.'
                  : 'The new keys are already committed. These files stay uncommitted unless you tick them.'}
              </Text>
            )
          )}
        </>
      )}
    </div>
  );
}

/** The commits of one Worker Group that are made but not deployed. Nothing when there are none. */
function WaitingSection({ changes }: { changes: GroupChanges }) {
  const { waiting } = changes;
  if (waiting.state === 'none') return null;
  return (
    <div className="section">
      <Text variant="body-md-semibold">Already waiting to be deployed</Text>
      {waiting.state === 'unknown' ? (
        <Text color="warning">Couldn't check: {waiting.message}</Text>
      ) : (
        <>
          <Text variant="body-sm-normal" color="subtle">
            Deploying this Worker Group sends these to the workers too.
          </Text>
          {waiting.commits.length > 0 ? (
            <Table
              aria-label={`Commits waiting to be deployed in ${changes.groupId}`}
              density="compact"
              columns={commitColumns}
              visibleColumns={['hash', 'message', 'author', 'date']}
              items={waiting.commits.map(toCommitRow)}
            />
          ) : (
            <Text color="subtle">{waiting.note}</Text>
          )}
        </>
      )}
    </div>
  );
}

/** Flags a Worker Group that has commits waiting, or that could not be checked. Nothing otherwise. */
function waitingPill(changes: GroupChanges) {
  const { waiting } = changes;
  if (waiting.state === 'none') return null;
  if (waiting.state === 'unknown') {
    return (
      <Pill appearance="default" variant="muted">
        Not checked
      </Pill>
    );
  }
  return (
    <Pill appearance="warning" variant="muted">
      {waiting.commits.length > 0 ? `${plural(waiting.commits.length, 'commit')} waiting` : 'Commits waiting'}
    </Pill>
  );
}

type GroupPanelProps = FileSelection & {
  changes: GroupChanges;
  action: DeployAction;
  onAction: (action: DeployAction) => void;
  defaultExpanded: boolean;
};

/** One Worker Group: the files to commit, what is already waiting, and what to do with it. */
function GroupPanel({ changes, action, onAction, selected, onSelect, defaultExpanded }: GroupPanelProps) {
  return (
    <Collapse
      title={changes.groupId}
      defaultExpanded={defaultExpanded}
      headerTrailingContentSlot={
        <div className="toolbar-row">
          {waitingPill(changes)}
          {selected.length === 0 && changes.waiting.state === 'none' ? (
            <Text color="subtle">Nothing to commit or deploy</Text>
          ) : (
            <ToggleButtonGroup
              aria-label={`What to do with ${changes.groupId}`}
              size="sm"
              disallowEmptySelection
              selectedKeys={[action]}
              onSelectionChange={(keys) => {
                const [key] = [...keys];
                if (key !== undefined) onAction(key as DeployAction);
              }}
              items={selected.length === 0 ? DEPLOY_ONLY_ITEMS : ACTION_ITEMS}
            />
          )}
        </div>
      }
    >
      <div className="modal-stack">
        <FilesSection changes={changes} selected={selected} onSelect={onSelect} />
        <WaitingSection changes={changes} />
      </div>
    </Collapse>
  );
}

type Warning = { appearance: 'warning' | 'info'; title: string; text: string };

const NO_UNDO = "A commit or deploy can't be undone from this app.";

/** The one notice under the Worker Groups, which follows what the user chose for each of them. */
function describeWarning(changes: GroupChanges[], actions: Record<string, DeployAction>): Warning {
  if (changes.every((group) => actions[group.groupId] === 'skip')) {
    return { appearance: 'info', title: 'Nothing is selected', text: 'Tick a file or choose an action to go on.' };
  }
  const deploying = changes.filter((group) => actions[group.groupId] === 'deploy');
  if (deploying.length === 0) {
    return {
      appearance: 'info',
      title: 'Nothing will be deployed',
      text: 'Workers keep the old keys until these Worker Groups are deployed.',
    };
  }
  const withWaiting = deploying.filter((group) => group.waiting.state === 'pending').map((group) => group.groupId);
  if (withWaiting.length > 0) {
    return {
      appearance: 'warning',
      title: `Deploying ${listOf(withWaiting)} also sends the waiting commits live`,
      text: `To hold them back, don't deploy ${withWaiting.length === 1 ? 'that Worker Group' : 'those Worker Groups'} yet. ${NO_UNDO}`,
    };
  }
  const unchecked = deploying.filter((group) => group.waiting.state === 'unknown').map((group) => group.groupId);
  return {
    appearance: 'warning',
    title: 'Deploying changes live workers',
    text: unchecked.length > 0 ? `${listOf(unchecked)} could not be checked for waiting commits. ${NO_UNDO}` : NO_UNDO,
  };
}

/** The review, progress and results of a commit & deploy. The caller supplies the buttons. */
export function DeployBody({ run }: { run: DeployRun }) {
  const { phase, groupIds, changes } = run;

  if (phase.name === 'confirm') {
    const messageMissing = run.showMessageError && run.message.trim() === '';
    if (!changes) {
      return <Spinner aria-label={`Checking ${plural(groupIds.length, 'Worker Group')}`} />;
    }
    const warning = describeWarning(changes, run.actions);
    return (
      <>
        <TextField
          label="Commit message"
          required
          value={run.message}
          onChange={run.setMessage}
          appearance={messageMissing ? 'danger' : 'default'}
          helperText={messageMissing ? 'Enter a commit message.' : undefined}
        />
        {changes.map((group) => (
          <GroupPanel
            key={group.groupId}
            changes={group}
            action={run.actions[group.groupId] ?? 'skip'}
            onAction={(action) => run.setAction(group.groupId, action)}
            selected={run.selectedFiles[group.groupId] ?? []}
            onSelect={(paths, selected) => run.setFilesSelected(group.groupId, paths, selected)}
            defaultExpanded={changes.length <= 3 || group.waiting.state !== 'none'}
          />
        ))}
        <Alert appearance={warning.appearance} title={warning.title}>
          {warning.text}
        </Alert>
      </>
    );
  }

  if (phase.name === 'running') {
    return (
      <>
        <Text as="p">
          Working on {plural(phase.total, 'Worker Group')}: {phase.done} done. Keep this window open.
        </Text>
        <Progress value={(phase.done / phase.total) * 100} aria-label="Committing and deploying Worker Groups" />
      </>
    );
  }

  const failed = phase.results.filter((result) => result.outcome === 'failed');
  const deployed = phase.results.filter((result) => result.outcome === 'deployed');
  const stillPending = phase.results.filter((result) => result.stillPending).map((result) => result.groupId);
  const rows: ResultRow[] = phase.results.map((result) => ({
    id: result.groupId,
    outcome: result.outcome,
    message: result.message,
  }));

  return (
    <>
      {deployed.length === phase.results.length ? (
        <Alert appearance="success" title={`Deployed ${plural(deployed.length, 'Worker Group')}`}>
          Workers pick up the new keys as they load the deployed configuration.
        </Alert>
      ) : failed.length > 0 ? (
        <Alert appearance="danger" title={`${plural(failed.length, 'Worker Group')} failed`}>
          Workers in {listOf(stillPending)} still use the old keys.
        </Alert>
      ) : stillPending.length > 0 ? (
        <Alert appearance="info" title={`${plural(stillPending.length, 'Worker Group')} not deployed`}>
          Workers in {listOf(stillPending)} keep the old keys until{' '}
          {stillPending.length === 1 ? 'that Worker Group is' : 'those Worker Groups are'} deployed.
        </Alert>
      ) : (
        <Alert appearance="success" title="Nothing left to deploy">
          Every Worker Group's workers already run its newest commit.
        </Alert>
      )}
      <Table
        aria-label="Commit and deploy results"
        density="compact"
        columns={resultColumns}
        visibleColumns={['id', 'outcome', 'message']}
        items={rows}
      />
    </>
  );
}
