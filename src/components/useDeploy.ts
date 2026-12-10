import { useEffect, useMemo, useRef, useState } from 'react';
import {
  commitAndDeploy,
  defaultSelection,
  loadDeployChanges,
  type DeployAction,
  type DeployResult,
  type GroupChanges,
  type SavedFiles,
} from '../lib/destinations';

export type DeployPhase =
  | { name: 'confirm' }
  | { name: 'running'; done: number; total: number }
  | { name: 'done'; results: DeployResult[] };

/** One commit & deploy session for a fixed set of Worker Groups, including retries of the failures. */
export type DeployRun = {
  groupIds: string[];
  phase: DeployPhase;
  /**
   * Per Worker Group, what a commit would contain and which commits are already waiting to be
   * deployed. Undefined while it is being read.
   */
  changes: GroupChanges[] | undefined;
  /** What will be done with each Worker Group. Empty until `changes` has been read. */
  actions: Record<string, DeployAction>;
  setAction: (groupId: string, action: DeployAction) => void;
  /** Per Worker Group, the uncommitted files ticked to be committed. */
  selectedFiles: Record<string, string[]>;
  /** Ticks or unticks `paths` in one Worker Group. */
  setFilesSelected: (groupId: string, paths: string[], selected: boolean) => void;
  /** Names what `start` will do, e.g. "Commit & deploy". Empty when there is nothing to start. */
  startLabel: string;
  message: string;
  setMessage: (message: string) => void;
  /** True once a run was attempted without a commit message. */
  showMessageError: boolean;
  /** Worker Groups whose last attempt failed. */
  failedGroupIds: string[];
  /** Runs the chosen action for every Worker Group that is not skipped. */
  start: () => void;
  /** Runs again for the Worker Groups that failed, without committing twice. */
  retryFailed: () => void;
};

/**
 * A Worker Group with commits already waiting is never deployed unless the user says so: the files
 * with the new keys are committed only, or it is left alone when none of them is uncommitted.
 */
function defaultAction(changes: GroupChanges): DeployAction {
  if (changes.waiting.state === 'none') return 'deploy';
  return defaultSelection(changes).length > 0 ? 'commit' : 'skip';
}

function describeStart(
  groupIds: string[],
  actions: Record<string, DeployAction>,
  selectedFiles: Record<string, string[]>,
): string {
  const acting = groupIds.filter((groupId) => actions[groupId] && actions[groupId] !== 'skip');
  if (acting.length === 0) return '';
  const committing = acting.filter((groupId) => (selectedFiles[groupId] ?? []).length > 0);
  const deploying = acting.filter((groupId) => actions[groupId] === 'deploy');
  if (deploying.length === 0) return 'Commit only';
  if (committing.length === 0) return 'Deploy';
  // The plain name when every Worker Group gets both; counts when they differ.
  const allBoth = committing.length === acting.length && deploying.length === acting.length;
  return allBoth ? 'Commit & deploy' : `Commit ${committing.length}, deploy ${deploying.length}`;
}

/**
 * @param initialSavedFiles The Worker Groups to commit and deploy, each with the files this session
 *   saved new keys to: only those are ticked to be committed until the user says otherwise. Read once.
 * @param onSettled Called after each run with that run's results.
 */
export function useDeploy(initialSavedFiles: SavedFiles, onSettled: (results: DeployResult[]) => void): DeployRun {
  const [savedFiles] = useState(initialSavedFiles);
  const groupIds = useMemo(() => Object.keys(savedFiles).sort(), [savedFiles]);
  const [phase, setPhase] = useState<DeployPhase>({ name: 'confirm' });
  const [message, setMessage] = useState('Update S3 credentials');
  const [showMessageError, setShowMessageError] = useState(false);
  const [changes, setChanges] = useState<GroupChanges[]>();
  const [chosenActions, setChosenActions] = useState<Record<string, DeployAction>>({});
  const [selectedFiles, setSelectedFiles] = useState<Record<string, string[]>>({});
  // Worker Groups whose commit succeeded but whose deploy did not: a retry must not commit again.
  const committed = useRef(new Set<string>());
  // Latest result per Worker Group, so a retry of the failures keeps the earlier successes listed.
  const latest = useRef(new Map<string, DeployResult>());

  useEffect(() => {
    let stale = false;
    void loadDeployChanges(savedFiles).then((loaded) => {
      if (stale) return;
      setChanges(loaded);
      setChosenActions(Object.fromEntries(loaded.map((group) => [group.groupId, defaultAction(group)])));
      setSelectedFiles(Object.fromEntries(loaded.map((group) => [group.groupId, defaultSelection(group)])));
    });
    return () => {
      stale = true;
    };
  }, [savedFiles]);

  // With no file ticked there is nothing to commit, and nothing to deploy unless a commit is waiting.
  const actions: Record<string, DeployAction> = {};
  for (const group of changes ?? []) {
    const chosen = chosenActions[group.groupId] ?? 'skip';
    const nothingTicked = (selectedFiles[group.groupId] ?? []).length === 0;
    const nothingToDo = nothingTicked && (chosen === 'commit' || group.waiting.state === 'none');
    actions[group.groupId] = nothingToDo ? 'skip' : chosen;
  }

  const run = async (ids: string[]) => {
    if (message.trim() === '') {
      setShowMessageError(true);
      return;
    }
    let done = 0;
    setPhase({ name: 'running', done, total: ids.length });
    const results = await Promise.all(
      ids.map(async (groupId) => {
        const result = await commitAndDeploy({
          groupId,
          message: message.trim(),
          deploy: actions[groupId] === 'deploy',
          files: selectedFiles[groupId] ?? [],
          keyFiles: savedFiles[groupId] ?? [],
          alreadyCommitted: committed.current.has(groupId),
        });
        if (result.committed) committed.current.add(groupId);
        done += 1;
        setPhase({ name: 'running', done, total: ids.length });
        return result;
      }),
    );
    for (const result of results) latest.current.set(result.groupId, result);
    setPhase({
      name: 'done',
      results: groupIds.map(
        (groupId): DeployResult =>
          latest.current.get(groupId) ?? {
            groupId,
            outcome: 'skipped',
            message: 'Left as it is: not committed, not deployed.',
            committed: false,
            committedFiles: [],
            stillPending: true,
          },
      ),
    });
    onSettled(results);
  };

  const failedGroupIds =
    phase.name === 'done'
      ? phase.results.filter((result) => result.outcome === 'failed').map((result) => result.groupId)
      : [];

  return {
    groupIds,
    phase,
    changes,
    actions,
    setAction: (groupId, action) => setChosenActions((current) => ({ ...current, [groupId]: action })),
    selectedFiles,
    setFilesSelected: (groupId, paths, selected) =>
      setSelectedFiles((current) => {
        const others = (current[groupId] ?? []).filter((path) => !paths.includes(path));
        return { ...current, [groupId]: selected ? [...others, ...paths] : others };
      }),
    startLabel: describeStart(groupIds, actions, selectedFiles),
    message,
    setMessage,
    showMessageError,
    failedGroupIds,
    start: () => void run(groupIds.filter((groupId) => actions[groupId] && actions[groupId] !== 'skip')),
    retryFailed: () => void run(failedGroupIds),
  };
}
