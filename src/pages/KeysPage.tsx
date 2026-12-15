import { useMemo, useState } from 'react';
import {
  Breadcrumb,
  Breadcrumbs,
  Button,
  Collapse,
  EmptyState,
  FilterToolbar,
  PageHeader,
  SelectPillter,
  Table,
  Text,
  defineColumns,
  type TableProps,
} from '@capra/core';
import { ReloadOutlined } from '@capra/icons';
import { PageAlerts } from '../components/PageAlerts';
import { useHostTheme } from '../host-theme';
import { CREDENTIALS, CREDENTIAL_KINDS, type CredentialKind } from '../lib/credentials';
import {
  KIND_LABELS,
  countByKind,
  groupByKey,
  uniqueItems,
  type ItemKind,
  type KeyGroup,
  type LoadResult,
} from '../lib/destinations';
import { plural } from '../lib/text';
import { isOnTile, type Tile } from '../lib/tiles';

/**
 * Which keys the list shows: those Sources and Collectors use, those Destinations use, or all of
 * them. Collectors go with Sources, as they do in Cribl's own navigation.
 */
export type KindFilter = 'source' | 'destination' | 'all';

const KIND_OPTIONS: { label: string; value: KindFilter }[] = [
  // Kept short: the filter pill cuts off a longer label.
  { label: 'Sources/Collectors', value: 'source' },
  { label: 'Destinations', value: 'destination' },
  { label: 'All', value: 'all' },
];

export const ALL_KEYS_TITLE = 'All keys';

/** "a covered Source or Collector", for sentences about what the list is looking for. */
const KIND_PHRASES: Record<KindFilter, string> = {
  source: 'a covered Source or Collector',
  destination: 'a covered Destination',
  all: 'a covered Source, Collector or Destination',
};

type TypeFilter = CredentialKind | 'all';

const TYPE_OPTIONS: { label: string; value: TypeFilter }[] = [
  { label: 'All', value: 'all' },
  ...CREDENTIAL_KINDS.map((kind) => ({ label: CREDENTIALS[kind].label, value: kind })),
];

function isShown(kind: ItemKind, filter: KindFilter): boolean {
  return filter === 'all' || (filter === 'destination') === (kind === 'destination');
}

/** One key in use, as a table row. */
type KeyItem = {
  id: string;
  name: string;
  type: string;
  /** How many Sources, Collectors and Destinations use the key. Sorts the column; `usedByText` is what it shows. */
  usedBy: number;
  usedByText: string;
  /** On a tile's list: how many of the tile's own items use the key, and their names. */
  usedHere: number;
  usedHereText: string;
  /** On a tile's list: how many other Sources, Collectors and Destinations use it. */
  alsoUsedBy: number;
  alsoUsedByText: string;
  groups: string;
  secrets: string;
};

type LockedItem = { id: string; name: string; kind: string; type: string; groupId: string; auth: string };

/** Names that fit in a table cell; the rest are counted. */
const MAX_NAMES = 3;

function listNames(names: string[]): string {
  const shown = names.slice(0, MAX_NAMES).join(', ');
  return names.length > MAX_NAMES ? `${shown} and ${names.length - MAX_NAMES} more` : shown;
}

type SortDescriptor = NonNullable<TableProps<KeyItem>['sortDescriptor']>;

const keyColumns = defineColumns<KeyItem>([
  {
    id: 'name',
    label: 'Key',
    allowsSorting: true,
    render: (name) => (name ? <Text variant="code">{name}</Text> : 'Not set'),
  },
  { id: 'type', label: 'Type', allowsSorting: true },
  { id: 'usedBy', label: 'Used by', allowsSorting: true, render: (_count, item) => item.usedByText },
  { id: 'usedHere', label: 'Used here by', allowsSorting: true, render: (_count, item) => item.usedHereText },
  { id: 'alsoUsedBy', label: 'Also used by', allowsSorting: true, render: (_count, item) => item.alsoUsedByText || '--' },
  { id: 'groups', label: 'Worker Groups', allowsSorting: true },
  { id: 'secrets', label: 'Stored in secrets', allowsSorting: true },
]);

const lockedColumns = defineColumns<LockedItem>([
  { id: 'name', label: 'Name' },
  { id: 'kind', label: 'Kind' },
  { id: 'type', label: 'Type' },
  { id: 'groupId', label: 'Worker Group' },
  { id: 'auth', label: 'Authentication' },
]);

type Props = {
  /** Lists only the keys this type uses. Without it, every key is listed. */
  tile: Tile | undefined;
  /** The last successful read, if any. Kept on screen while a refresh runs. */
  data: LoadResult | undefined;
  isLoading: boolean;
  /** Set when the read failed. */
  errorMessage: string | undefined;
  /** Worker Groups with keys this session saved but has not deployed. */
  undeployed: string[];
  /** The full list only: whose keys it shows. */
  usedBy: KindFilter;
  onUsedByChange: (usedBy: KindFilter) => void;
  onHome: () => void;
  onReload: () => void;
  onRotate: (keyGroup: KeyGroup) => void;
  onDeploy: (groupIds: string[]) => void;
};

/** The keys in use, each with one action: rotate it. Either those of one tile, or all of them. */
export function KeysPage({
  tile,
  data,
  isLoading,
  errorMessage,
  undeployed,
  usedBy,
  onUsedByChange,
  onHome,
  onReload,
  onRotate,
  onDeploy,
}: Props) {
  const theme = useHostTheme();
  const [filterText, setFilterText] = useState('');
  const [type, setType] = useState<TypeFilter>('all');
  const [sort, setSort] = useState<SortDescriptor>({
    column: tile ? 'usedHere' : 'usedBy',
    direction: 'descending',
  });

  const allKeyGroups = useMemo(() => groupByKey(data?.rows ?? []), [data]);
  // A key stays whole: one that both Sources and Destinations use is listed under either choice,
  // and rotating it covers everything that uses it.
  const keyGroups = useMemo(
    () =>
      allKeyGroups.filter((group) =>
        group.rows.some((row) => (tile ? isOnTile(tile, row) : isShown(row.kind, usedBy))),
      ),
    [allKeyGroups, tile, usedBy],
  );
  const lockedRows = useMemo(
    () =>
      (data?.rows ?? []).filter(
        (row) =>
          row.isDisabled &&
          (tile ? isOnTile(tile, row) : isShown(row.kind, usedBy) && (type === 'all' || row.credential === type)),
      ),
    [data, tile, usedBy, type],
  );
  const lockedItems: LockedItem[] = lockedRows.map((row) => ({
    id: row.id,
    name: row.itemId,
    kind: KIND_LABELS[row.kind],
    type: row.type,
    groupId: row.groupId,
    auth: row.auth,
  }));

  const visibleItems = useMemo(() => {
    const needle = filterText.trim().toLowerCase();
    const items: KeyItem[] = keyGroups
      .filter((group) => {
        if (type !== 'all' && group.credential !== type) return false;
        if (!needle) return true;
        // Match the key itself and everything that uses it, so "which key does s3_dns use?" works.
        const haystack = [
          group.identity.name,
          CREDENTIALS[group.credential].label,
          ...group.groupIds,
          ...group.secretIds,
          ...group.rows.flatMap((row) => [row.itemId, row.location]),
        ];
        return haystack.some((value) => value.toLowerCase().includes(needle));
      })
      .map((group) => {
        const users = uniqueItems(group.rows);
        const here = tile ? users.filter((row) => isOnTile(tile, row)) : [];
        const others = tile ? users.filter((row) => !isOnTile(tile, row)) : [];
        return {
          id: group.id,
          name: group.identity.name,
          type: CREDENTIALS[group.credential].label,
          usedBy: users.length,
          usedByText: countByKind(users),
          usedHere: here.length,
          usedHereText: listNames([...new Set(here.map((row) => row.itemId))].sort()),
          alsoUsedBy: others.length,
          alsoUsedByText: countByKind(others),
          groups: group.groupIds.join(', '),
          secrets: group.secretIds.join(', '),
        };
      });

    const column = sort.column as keyof KeyItem;
    const direction = sort.direction === 'descending' ? -1 : 1;
    return items.sort((a, b) => {
      const [x, y] = [a[column], b[column]];
      const order =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true });
      return direction * order;
    });
  }, [keyGroups, tile, filterText, type, sort]);

  const hasFilter = filterText.trim() !== '' || type !== 'all';
  const clearFilter = () => {
    setFilterText('');
    setType('all');
  };
  // Skeleton rows only for the first read; a refresh keeps the current rows on screen.
  const showSkeleton = isLoading && !data;
  // When the chosen kind has no keys but the other one does, offer the way there.
  const other =
    !tile && usedBy !== 'all' && keyGroups.length === 0 && allKeyGroups.length > 0
      ? KIND_OPTIONS.find((option) => option.value === (usedBy === 'source' ? 'destination' : 'source'))
      : undefined;
  const usedByLabel = usedBy === 'source' ? 'Sources or Collectors' : 'Destinations';

  return (
    <main className="page">
      <PageHeader
        breadcrumbs={
          <Breadcrumbs>
            <Breadcrumb onPress={onHome}>Keys</Breadcrumb>
            <Breadcrumb>{tile ? tile.title : ALL_KEYS_TITLE}</Breadcrumb>
          </Breadcrumbs>
        }
        actions={
          <Button size="sm" leadingIcon={ReloadOutlined} pending={isLoading} onClick={onReload}>
            Refresh
          </Button>
        }
      />

      <div className="page-content">
        <div className="span-12">
          <Text as="p" color="subtle">
            {tile
              ? `The keys these ${KIND_LABELS[tile.kind]}s use. Rotating one also updates everything under Also used by.`
              : 'Choose the key you are replacing. Every Source, Collector, Destination and secret that uses it, in any Worker Group, gets the new one.'}
          </Text>
        </div>

        <PageAlerts
          errorMessage={errorMessage}
          failures={data?.failures ?? []}
          undeployed={undeployed}
          onReload={onReload}
          onDeploy={onDeploy}
        />

        {errorMessage === undefined && (
          <div className="span-12 table-module">
            {!tile && (
              // Capra's simple filtering row: the filter input first, then the filter pills right after it.
              <div className="filter-row">
                <FilterToolbar
                  selectedKeys={new Set()}
                  filterInputProps={{
                    'aria-label': 'Filter keys',
                    placeholder: 'Filter keys',
                    value: filterText,
                    onChange: setFilterText,
                  }}
                />
                <SelectPillter
                  label="Used by"
                  options={KIND_OPTIONS}
                  selectedValues={[usedBy]}
                  onChange={([value]) =>
                    onUsedByChange(KIND_OPTIONS.find((option) => option.value === value)?.value ?? 'all')
                  }
                />
                <SelectPillter
                  label="Type"
                  options={TYPE_OPTIONS}
                  selectedValues={[type]}
                  onChange={([value]) => setType(TYPE_OPTIONS.find((option) => option.value === value)?.value ?? 'all')}
                />
              </div>
            )}

            {isLoading || visibleItems.length > 0 ? (
              <div className="table-scroll">
                <Table
                  aria-label={tile ? `Keys of ${tile.title}` : 'Keys in use'}
                  columns={keyColumns}
                  visibleColumns={
                    tile
                      ? ['name', 'usedHere', 'alsoUsedBy', 'groups', 'secrets']
                      : ['name', 'type', 'usedBy', 'groups', 'secrets']
                  }
                  items={visibleItems}
                  isLoading={showSkeleton}
                  sortDescriptor={sort}
                  onSortChange={setSort}
                  // The loading skeleton has no action cell, so the action column is added once rows exist.
                  renderActionColumn={showSkeleton ? undefined : (item) => (
                    // Rotate is the one thing to do on this page, so it carries the primary style in every row.
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        const keyGroup = keyGroups.find((group) => group.id === item.id);
                        if (keyGroup) onRotate(keyGroup);
                      }}
                    >
                      Rotate
                    </Button>
                  )}
                />
              </div>
            ) : hasFilter ? (
              <EmptyState
                theme={theme}
                illustration="MissingSock"
                title="No keys match"
                description="Nothing matches the current filter. Clear it to see every key in use."
              >
                <Button onClick={clearFilter}>Clear filter</Button>
              </EmptyState>
            ) : tile ? (
              <EmptyState
                theme={theme}
                illustration="EmptyFolder"
                title="No keys to rotate"
                description={`None of the ${tile.title} has a key this app can change.`}
              />
            ) : (
              <EmptyState
                theme={theme}
                illustration="EmptyFolder"
                title={usedBy === 'all' ? 'No keys to rotate' : `No keys used by ${usedByLabel}`}
                description={`None of the ${plural(data?.groupCount ?? 0, 'Worker Group')} this app can read has ${KIND_PHRASES[usedBy]} with keys stored in Cribl.`}
              >
                {other && <Button onClick={() => onUsedByChange(other.value)}>{`Show ${other.label}`}</Button>}
              </EmptyState>
            )}
          </div>
        )}

        {lockedItems.length > 0 && (
          <div className="span-12">
            <Collapse title={`${countByKind(uniqueItems(lockedRows))} can't be rotated here`}>
              <div className="modal-stack">
                <Text as="p" color="subtle">
                  Auto and certificate authentication keep no key in Cribl. A secret can only be changed here if it is
                  stored in the Worker Group and of the right type: an API key pair for AWS, text for Azure. A key
                  set by an expression or a variable is left as it is.
                </Text>
                <Table
                  aria-label="What can't be rotated here"
                  density="compact"
                  columns={lockedColumns}
                  visibleColumns={['name', 'kind', 'type', 'groupId', 'auth']}
                  items={lockedItems}
                />
              </div>
            </Collapse>
          </div>
        )}
      </div>
    </main>
  );
}
