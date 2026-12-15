import { useMemo } from 'react';
import { Breadcrumb, Breadcrumbs, Button, Checkbox, EmptyState, FilterToolbar, PageHeader, Spinner, Text } from '@capra/core';
import { ReloadOutlined } from '@capra/icons';
import { PageAlerts } from '../components/PageAlerts';
import { useHostTheme } from '../host-theme';
import type { LoadResult } from '../lib/destinations';
import { plural } from '../lib/text';
import { TILE_SECTIONS, countTile, tileMatches, type Tile, type TileCounts } from '../lib/tiles';

type Props = {
  /** The last successful read, if any. Kept on screen while a refresh runs. */
  data: LoadResult | undefined;
  isLoading: boolean;
  /** Set when the read failed. */
  errorMessage: string | undefined;
  /** Worker Groups with keys this session saved but has not deployed. */
  undeployed: string[];
  search: string;
  onSearchChange: (search: string) => void;
  /** Whether the types nothing uses have a tile too. */
  showUnused: boolean;
  onShowUnusedChange: (showUnused: boolean) => void;
  onReload: () => void;
  onDeploy: (groupIds: string[]) => void;
  onOpenTile: (tile: Tile) => void;
  onViewAll: () => void;
};

/** The line under a tile's name. */
function countLabel({ keys, locked }: TileCounts): string {
  if (keys > 0) return plural(keys, 'key');
  return locked > 0 ? `${locked} can't be rotated` : 'None in use';
}

/** Landing page: a tile for each type of Source, Collector and Destination in use, with how many keys it uses. */
export function HomePage({
  data,
  isLoading,
  errorMessage,
  undeployed,
  search,
  onSearchChange,
  showUnused,
  onShowUnusedChange,
  onReload,
  onDeploy,
  onOpenTile,
  onViewAll,
}: Props) {
  const theme = useHostTheme();
  const rows = data?.rows;
  // Which types are in use is not known until the first read has finished, so there are no tiles before it.
  const sections = useMemo(
    () =>
      TILE_SECTIONS.map((section) => ({
        ...section,
        tiles: section.tiles
          .map((tile) => {
            const counts = countTile(tile, rows ?? []);
            return { tile, counts, isUnused: counts.keys + counts.locked === 0 };
          })
          .filter(({ tile, isUnused }) => (showUnused || !isUnused) && tileMatches(tile, rows ?? [], search)),
      })).filter((section) => section.tiles.length > 0),
    [rows, search, showUnused],
  );

  return (
    <main className="page">
      <PageHeader
        breadcrumbs={
          <Breadcrumbs>
            <Breadcrumb>Keys</Breadcrumb>
          </Breadcrumbs>
        }
        actions={
          <div className="toolbar-row">
            <Button size="sm" onClick={onViewAll}>
              View all keys
            </Button>
            <Button size="sm" leadingIcon={ReloadOutlined} pending={isLoading} onClick={onReload}>
              Refresh
            </Button>
          </div>
        }
      />

      <div className="page-content">
        <div className="span-12">
          <Text as="p" color="subtle">
            Choose where the key is used. Rotating it updates everything else that uses the same key too.
          </Text>
        </div>

        <PageAlerts
          errorMessage={errorMessage}
          failures={data?.failures ?? []}
          undeployed={undeployed}
          onReload={onReload}
          onDeploy={onDeploy}
        />

        {!rows && errorMessage === undefined && (
          <div className="span-12">
            <Spinner aria-label="Reading the keys of every Worker Group" />
          </div>
        )}

        {rows && (
          <>
            <div className="span-12 filter-row">
              <FilterToolbar
                selectedKeys={new Set()}
                filterInputProps={{
                  'aria-label': 'Find a tile by type, key or name',
                  placeholder: 'Find a type or key',
                  value: search,
                  onChange: onSearchChange,
                }}
              />
              <Checkbox checked={showUnused} onChange={(event) => onShowUnusedChange(event.target.checked)}>
                Show types not in use
              </Checkbox>
            </div>

            {sections.map(({ kind, label, tiles }) => (
              <section className="span-12 tile-section" key={kind} aria-labelledby={`tiles-${kind}`}>
                <Text as="h2" variant="heading-sm" id={`tiles-${kind}`}>
                  {label}
                </Text>
                <div className="tiles">
                  {tiles.map(({ tile, counts, isUnused }) => (
                    <button
                      type="button"
                      key={tile.id}
                      className={kind === 'collector' ? 'tile tile-collector' : 'tile'}
                      disabled={isUnused}
                      onClick={() => onOpenTile(tile)}
                    >
                      <span className="tile-logo">
                        <tile.Logo size="xl" aria-hidden />
                      </span>
                      <span className="tile-text">
                        <Text variant="body-sm-normal" color="subtle">
                          {tile.vendor}
                        </Text>
                        <Text variant="body-md-semibold" color={isUnused ? 'subtle' : 'default'}>
                          {tile.name}
                        </Text>
                        <Text variant="body-sm-normal" color={counts.keys > 0 ? 'accent' : 'subtle'}>
                          {countLabel(counts)}
                        </Text>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ))}

            {sections.length === 0 && (
              <div className="span-12">
                {search.trim() ? (
                  <EmptyState
                    theme={theme}
                    illustration="MissingSock"
                    title="Nothing matches"
                    description={`No type, key or name ${showUnused ? '' : 'in use '}matches. Clear the search to see every tile.`}
                  >
                    <Button onClick={() => onSearchChange('')}>Clear search</Button>
                  </EmptyState>
                ) : (
                  <EmptyState
                    theme={theme}
                    illustration="EmptyFolder"
                    title="No keys to rotate"
                    description={`None of the ${plural(data?.groupCount ?? 0, 'Worker Group')} this app can read has a covered Source, Collector or Destination.`}
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
