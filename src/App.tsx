import { useCallback, useEffect, useState } from 'react';
import { Toast } from '@capra/core';
import { errorMessage } from './api/cribl';
import { DeployModal } from './components/DeployModal';
import {
  fileSavedTo,
  loadItems,
  type DeployResult,
  type KeyGroup,
  type LoadResult,
  type SavedFiles,
  type SecretInfo,
  type UpdateResult,
} from './lib/destinations';
import type { Tile } from './lib/tiles';
import { HomePage } from './pages/HomePage';
import { ALL_KEYS_TITLE, KeysPage, type KindFilter } from './pages/KeysPage';
import { RotateFlow } from './pages/RotateFlow';

type LoadState =
  | { status: 'loading'; previous?: LoadResult }
  | { status: 'ready'; data: LoadResult }
  | { status: 'error'; message: string };

/** A list of keys: those of one tile, or every key when there is no tile. */
type KeyList = { name: 'keys'; tile?: Tile };

/**
 * Which screen is showing. The rotate flow works from the data as it was when the flow opened, and
 * goes back to the list it was opened from.
 */
type View = { name: 'home' } | KeyList | { name: 'rotate'; keyGroup: KeyGroup; secrets: SecretInfo[]; from: KeyList };

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function App() {
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [view, setView] = useState<View>({ name: 'home' });
  const [deployGroups, setDeployGroups] = useState<string[] | null>(null);
  /** These are kept here so a page comes back the way it was left. */
  const [search, setSearch] = useState('');
  const [showUnused, setShowUnused] = useState(false);
  const [usedBy, setUsedBy] = useState<KindFilter>('all');
  /**
   * Worker Groups with keys this session saved but has not deployed, each with the files the keys
   * were saved to and that this session has not committed yet.
   */
  const [undeployed, setUndeployed] = useState<SavedFiles>({});
  const undeployedGroups = Object.keys(undeployed).sort();

  /** Bumped to request a fresh read of every Worker Group's Sources and Destinations. */
  const [requestId, setRequestId] = useState(0);

  useEffect(() => {
    // Only the newest request may update the list.
    let stale = false;
    loadItems().then(
      (data) => {
        if (!stale) setLoad({ status: 'ready', data });
      },
      (err: unknown) => {
        if (!stale) setLoad({ status: 'error', message: errorMessage(err) });
      },
    );
    return () => {
      stale = true;
    };
  }, [requestId]);

  const reload = useCallback(() => {
    setLoad((current) => ({ status: 'loading', previous: current.status === 'ready' ? current.data : undefined }));
    setRequestId((id) => id + 1);
  }, []);

  const data = load.status === 'ready' ? load.data : load.status === 'loading' ? load.previous : undefined;

  const onUpdated = (results: UpdateResult[]) => {
    setUndeployed((current) => {
      const next = { ...current };
      for (const { ok, target } of results) {
        if (ok) next[target.groupId] = uniqueSorted([...(next[target.groupId] ?? []), fileSavedTo(target)]);
      }
      return next;
    });
    // The list behind the flow shows the new keys as soon as the user returns to it.
    reload();
  };

  const onDeploySettled = (results: DeployResult[]) => {
    setUndeployed((current) => {
      const next = { ...current };
      for (const result of results) {
        if (!(result.groupId in next)) continue;
        // Committed-only, skipped-by-choice and failed Worker Groups still have workers on the old keys.
        if (!result.stillPending) delete next[result.groupId];
        else next[result.groupId] = next[result.groupId].filter((file) => !result.committedFiles.includes(file));
      }
      return next;
    });
  };

  const goHome = () => setView({ name: 'home' });

  if (view.name === 'rotate') {
    const goBack = () => setView(view.from);
    return (
      <RotateFlow
        keyGroup={view.keyGroup}
        secrets={view.secrets}
        onUpdated={onUpdated}
        onDeploySettled={onDeploySettled}
        savedFiles={undeployed}
        trail={[
          { label: 'Keys', onPress: goHome },
          { label: view.from.tile?.title ?? ALL_KEYS_TITLE, onPress: goBack },
        ]}
        onExit={goBack}
      />
    );
  }

  const shared = {
    data,
    isLoading: load.status === 'loading',
    errorMessage: load.status === 'error' ? load.message : undefined,
    undeployed: undeployedGroups,
    onReload: reload,
    onDeploy: setDeployGroups,
  };

  return (
    <>
      {view.name === 'home' ? (
        <HomePage
          {...shared}
          search={search}
          onSearchChange={setSearch}
          showUnused={showUnused}
          onShowUnusedChange={setShowUnused}
          onOpenTile={(tile) => setView({ name: 'keys', tile })}
          onViewAll={() => setView({ name: 'keys' })}
        />
      ) : (
        <KeysPage
          {...shared}
          tile={view.tile}
          usedBy={usedBy}
          onUsedByChange={setUsedBy}
          onHome={goHome}
          onRotate={(keyGroup) => setView({ name: 'rotate', keyGroup, secrets: data?.secrets ?? [], from: view })}
        />
      )}
      {deployGroups && (
        <DeployModal
          savedFiles={Object.fromEntries(deployGroups.map((groupId) => [groupId, undeployed[groupId] ?? []]))}
          onSettled={onDeploySettled}
          onClose={() => {
            setDeployGroups(null);
            if (undeployedGroups.length === 0) Toast.success('All new keys are deployed');
          }}
        />
      )}
    </>
  );
}

export default App;
