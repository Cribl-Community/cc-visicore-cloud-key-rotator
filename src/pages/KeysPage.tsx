import { useMemo, useState } from 'react';
import {
  Alert,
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
import { useHostTheme } from '../host-theme';
import {
  KIND_LABELS,
  countByKind,
  groupByAccessKey,
  type ItemKind,
  type KeyGroup,
  type LoadResult,
} from '../lib/destinations';
import { listOf, plural } from '../lib/text';

/** Which access keys the list shows: those Sources use, those Destinations use, or all of them. */
export type KindFilter = ItemKind | 'all';

const KIND_OPTIONS: { label: string; value: KindFilter }[] = [
  { label: 'Sources', value: 'source' },
  { label: 'Destinations', value: 'destination' },
  { label: 'Sources and Destinations', value: 'all' },
];

/** "an S3 Source", for sentences about what the list is looking for. */
const KIND_PHRASES: Record<KindFilter, string> = {
  source: 'an S3 Source',
  destination: 'an S3 Destination',
  all: 'an S3 Source or Destination',
};

/** One access key in use, as a table row. */
type KeyItem = {
  id: string;
  accessKey: string;
  /** How many Sources and Destinations use the key. Sorts the column; `usedByText` is what it shows. */
  usedBy: number;
  usedByText: string;
  groups: string;
  secrets: string;
};

type LockedItem = { id: string; name: string; kind: string; groupId: string; auth: string };

type SortDescriptor = NonNullable<TableProps<KeyItem>['sortDescriptor']>;

const keyColumns = defineColumns<KeyItem>([
  {
    id: 'accessKey',
    label: 'Access key',
    allowsSorting: true,
    render: (accessKey) => (accessKey ? <Text variant="code">{accessKey}</Text> : 'Not set'),
  },
  { id: 'usedBy', label: 'Used by', allowsSorting: true, render: (_count, item) => item.usedByText },
  { id: 'groups', label: 'Worker Groups', allowsSorting: true },
  { id: 'secrets', label: 'Stored in secrets', allowsSorting: true },
]);

const lockedColumns = defineColumns<LockedItem>([
  { id: 'name', label: 'Name' },
  { id: 'kind', label: 'Kind' },
  { id: 'groupId', label: 'Worker Group' },
  { id: 'auth', label: 'Authentication' },
]);

type Props = {
  /** The last successful read, if any. Kept on screen while a refresh runs. */
  data: LoadResult | undefined;
  isLoading: boolean;
  /** Set when the read failed. */
  errorMessage: string | undefined;
  /** Worker Groups with keys this session saved but has not deployed. */
  undeployed: string[];
  /** Whether the list shows the keys of Sources, of Destinations, or all of them. */
  usedBy: KindFilter;
  onUsedByChange: (usedBy: KindFilter) => void;
  onReload: () => void;
  onRotate: (keyGroup: KeyGroup) => void;
  onDeploy: (groupIds: string[]) => void;
};

/** Landing page: every access key the S3 Sources and Destinations use, each with one action — rotate it. */
export function KeysPage({
  data,
  isLoading,
  errorMessage,
  undeployed,
  usedBy,
  onUsedByChange,
  onReload,
  onRotate,
  onDeploy,
}: Props) {
  const theme = useHostTheme();
  const [filterText, setFilterText] = useState('');
  const [sort, setSort] = useState<SortDescriptor>({ column: 'usedBy', direction: 'descending' });

  const allKeyGroups = useMemo(() => groupByAccessKey(data?.rows ?? []), [data]);
  // A key stays whole: one that both Sources and Destinations use is listed under either choice,
  // and rotating it covers everything that uses it.
  const keyGroups = useMemo(
    () => allKeyGroups.filter((group) => usedBy === 'all' || group.rows.some((row) => row.kind === usedBy)),
    [allKeyGroups, usedBy],
  );
  const lockedRows = useMemo(
    () => (data?.rows ?? []).filter((row) => row.isDisabled && (usedBy === 'all' || row.kind === usedBy)),
    [data, usedBy],
  );
  const lockedItems: LockedItem[] = lockedRows.map((row) => ({
    id: row.id,
    name: row.itemId,
    kind: KIND_LABELS[row.kind],
    groupId: row.groupId,
    auth: row.auth,
  }));

  const visibleItems = useMemo(() => {
    const needle = filterText.trim().toLowerCase();
    const items: KeyItem[] = keyGroups
      .filter((group) => {
        if (!needle) return true;
        // Match the key itself and everything that uses it, so "which key does s3_dns use?" works.
        const haystack = [
          group.accessKey,
          ...group.groupIds,
          ...group.secretIds,
          ...group.rows.flatMap((row) => [row.itemId, row.location]),
        ];
        return haystack.some((value) => value.toLowerCase().includes(needle));
      })
      .map((group) => ({
        id: group.id,
        accessKey: group.accessKey,
        usedBy: group.rows.length,
        usedByText: countByKind(group.rows),
        groups: group.groupIds.join(', '),
        secrets: group.secretIds.join(', '),
      }));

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
  }, [keyGroups, filterText, sort]);

  const hasFilter = filterText.trim() !== '';
  // Skeleton rows only for the first read; a refresh keeps the current rows on screen.
  const showSkeleton = isLoading && !data;
  // When the chosen kind has no keys but the other one does, offer the way there.
  const otherKind: ItemKind | undefined =
    usedBy !== 'all' && keyGroups.length === 0 && allKeyGroups.length > 0
      ? usedBy === 'source'
        ? 'destination'
        : 'source'
      : undefined;

  return (
    <main className="page">
      <PageHeader
        breadcrumbs={
          <Breadcrumbs>
            <Breadcrumb>Access keys</Breadcrumb>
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
            Choose the access key you are replacing. Every S3 Source, Destination and secret that uses it, in
            any Worker Group, gets the new key.
          </Text>
        </div>

        {errorMessage !== undefined && (
          <div className="span-12">
            <Alert
              appearance="danger"
              title="Couldn't load the access keys"
              action={{ label: 'Try again', onClick: onReload }}
            >
              {errorMessage}
            </Alert>
          </div>
        )}

        {undeployed.length > 0 && (
          <div className="span-12">
            <Alert
              appearance="warning"
              title="New keys are saved but not deployed"
              action={{ label: 'Commit & deploy', onClick: () => onDeploy(undeployed) }}
            >
              Workers in {listOf(undeployed)} keep using the old keys until you commit and deploy.
            </Alert>
          </div>
        )}

        {data && data.failures.length > 0 && (
          <div className="span-12">
            <Alert appearance="warning" title={`Couldn't read ${plural(data.failures.length, 'Worker Group')}`}>
              {data.failures.map((failure) => `${failure.groupId}: ${failure.message}`).join(' · ')}
            </Alert>
          </div>
        )}

        {errorMessage === undefined && (
          <div className="span-12 table-module">
            {/* Capra's simple filtering row: the filter input first, then the filter pill right after it. */}
            <div className="filter-row">
              <FilterToolbar
                selectedKeys={new Set()}
                filterInputProps={{
                  'aria-label': 'Filter access keys',
                  placeholder: 'Filter access keys',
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
            </div>

            {isLoading || visibleItems.length > 0 ? (
              <div className="table-scroll">
                <Table
                  aria-label="Access keys in use"
                  columns={keyColumns}
                  visibleColumns={['accessKey', 'usedBy', 'groups', 'secrets']}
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
                title="No access keys match"
                description="Nothing matches the current filter. Clear it to see every access key in use."
              >
                <Button onClick={() => setFilterText('')}>Clear filter</Button>
              </EmptyState>
            ) : (
              <EmptyState
                theme={theme}
                illustration="EmptyFolder"
                title={usedBy === 'all' ? 'No access keys to rotate' : `No access keys used by ${KIND_LABELS[usedBy]}s`}
                description={`None of the ${plural(data?.groupCount ?? 0, 'Worker Group')} this app can read has ${KIND_PHRASES[usedBy]} with keys stored in Cribl.`}
              >
                {otherKind && (
                  <Button onClick={() => onUsedByChange(otherKind)}>{`Show ${KIND_LABELS[otherKind]}s`}</Button>
                )}
              </EmptyState>
            )}
          </div>
        )}

        {lockedItems.length > 0 && (
          <div className="span-12">
            <Collapse title={`${countByKind(lockedRows)} can't be rotated here`}>
              <div className="modal-stack">
                <Text as="p" color="subtle">
                  Auto authentication keeps no keys in Cribl. A secret can only be changed here if it is an API
                  key pair stored in the Worker Group. A key set by an expression or a variable is left as it is.
                </Text>
                <Table
                  aria-label="What can't be rotated here"
                  density="compact"
                  columns={lockedColumns}
                  visibleColumns={usedBy === 'all' ? ['name', 'kind', 'groupId', 'auth'] : ['name', 'groupId', 'auth']}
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
