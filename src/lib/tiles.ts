// The tiles of the homepage: one for each covered type of Source, Collector and Destination. The
// homepage shows those that are in use, and the rest on request.

import { AwsS3, AwsSecurityLake, MsAzureBlobs, MsAzureBrand, MsAzureEventHubs } from '@capra/icons/logos';
import type { ItemKind } from '../api/cribl';
import type { CoveredTypeId } from './credentials';
import { KINDS, KIND_LABELS, uniqueItems, type ItemRow } from './destinations';

type TileFace = {
  /** The small line above the name, as on Cribl's own tiles. */
  vendor: string;
  name: string;
  Logo: typeof AwsS3;
};

export type Tile = TileFace & {
  id: string;
  kind: ItemKind;
  typeId: string;
  /** What the tile opens, e.g. "Amazon S3 Sources". */
  title: string;
};

/** In the order they are shown. Keyed by type, so a covered type without a tile does not compile. */
const FACES: { [K in ItemKind]: Record<CoveredTypeId<K>, TileFace> } = {
  source: {
    s3: { vendor: 'Amazon', name: 'S3', Logo: AwsS3 },
    s3_inventory: { vendor: 'Amazon', name: 'S3 Inventory', Logo: AwsS3 },
    security_lake: { vendor: 'Amazon', name: 'Security Lake', Logo: AwsSecurityLake },
    azure_blob: { vendor: 'Azure', name: 'Blob Storage', Logo: MsAzureBlobs },
    azure_vnet_flow_log: { vendor: 'Azure', name: 'VNet Flow Logs', Logo: MsAzureBrand },
    eventhub: { vendor: 'Azure', name: 'Event Hubs', Logo: MsAzureEventHubs },
    eventhub_amqp: { vendor: 'Azure', name: 'Event Hubs (AMQP)', Logo: MsAzureEventHubs },
  },
  collector: {
    s3: { vendor: 'Collectors', name: 'S3', Logo: AwsS3 },
    azure_blob: { vendor: 'Collectors', name: 'Azure Blob', Logo: MsAzureBlobs },
  },
  destination: {
    s3: { vendor: 'Amazon', name: 'S3', Logo: AwsS3 },
    dl_s3: { vendor: 'Amazon', name: 'S3 data lake', Logo: AwsS3 },
    security_lake: { vendor: 'Amazon', name: 'Security Lake', Logo: AwsSecurityLake },
    azure_blob: { vendor: 'Azure', name: 'Blob Storage', Logo: MsAzureBlobs },
    azure_eventhub: { vendor: 'Azure', name: 'Event Hubs', Logo: MsAzureEventHubs },
  },
};

export type TileSection = { kind: ItemKind; label: string; tiles: Tile[] };

export const TILE_SECTIONS: TileSection[] = KINDS.map((kind) => {
  const label = `${KIND_LABELS[kind]}s`;
  const faces: [string, TileFace][] = Object.entries(FACES[kind]);
  return {
    kind,
    label,
    tiles: faces.map(([typeId, face]) => ({
      ...face,
      id: `${kind}/${typeId}`,
      kind,
      typeId,
      title: kind === 'collector' ? `${face.name} ${label}` : `${face.vendor} ${face.name} ${label}`,
    })),
  };
});

export function isOnTile(tile: Tile, row: ItemRow): boolean {
  return row.kind === tile.kind && row.typeId === tile.typeId;
}

/** What a tile says about the items behind it. */
export type TileCounts = {
  /** Different keys the items use that this app can replace. */
  keys: number;
  /** Items whose key can't be replaced here. */
  locked: number;
};

export function countTile(tile: Tile, rows: ItemRow[]): TileCounts {
  const own = rows.filter((row) => isOnTile(tile, row));
  return {
    keys: new Set(own.filter((row) => !row.isDisabled).map((row) => row.identity.id)).size,
    locked: uniqueItems(own.filter((row) => row.isDisabled)).length,
  };
}

/** True when the search text is in the tile's own name, or in anything the items behind it are found by. */
export function tileMatches(tile: Tile, rows: ItemRow[], search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  const own = rows.filter((row) => isOnTile(tile, row));
  return [
    tile.title,
    ...own.flatMap((row) => [row.identity.name, row.itemId, row.location, row.secretId, row.groupId]),
  ].some((value) => value.toLowerCase().includes(needle));
}
