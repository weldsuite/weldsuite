/**
 * Where each bin stands on the map: an aisle is a column, its racks run down it
 * and the bins of a rack lie side by side. It works for any number of aisles and
 * racks; bins without an aisle are not drawn and are listed instead.
 */
import type { MapBin } from '@weldsuite/app-api-client/schemas/stash-assistant';

export const CELL = 34;
const GAP = 4;
const AISLE_GAP = 40;
const RACK_GAP = 14;
const HEADER = 24;
/** A longer rack wraps onto another row. */
const PER_ROW = 4;

export interface PlacedBin {
  bin: MapBin;
  x: number;
  y: number;
}

export interface MapLayout {
  width: number;
  height: number;
  aisles: Array<{ name: string; x: number; width: number }>;
  cells: PlacedBin[];
  noAisle: MapBin[];
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

export function layoutMap(bins: readonly MapBin[]): MapLayout {
  const byAisle = new Map<string, MapBin[]>();
  const noAisle: MapBin[] = [];
  for (const bin of bins) {
    if (!bin.aisle) noAisle.push(bin);
    else byAisle.set(bin.aisle, [...(byAisle.get(bin.aisle) ?? []), bin]);
  }
  const aisles: MapLayout['aisles'] = [];
  const cells: PlacedBin[] = [];
  let x = 0;
  let height = 0;
  for (const name of [...byAisle.keys()].sort(natural)) {
    const racks = new Map<string, MapBin[]>();
    for (const bin of byAisle.get(name)!) racks.set(bin.rack ?? '', [...(racks.get(bin.rack ?? '') ?? []), bin]);
    let y = HEADER;
    let columns = 1;
    for (const rack of [...racks.keys()].sort(natural)) {
      const list = racks.get(rack)!.sort((a, b) => natural(a.code, b.code));
      list.forEach((bin, index) => {
        cells.push({ bin, x: x + (index % PER_ROW) * (CELL + GAP), y: y + Math.floor(index / PER_ROW) * (CELL + GAP) });
      });
      columns = Math.max(columns, Math.min(PER_ROW, list.length));
      y += Math.ceil(list.length / PER_ROW) * (CELL + GAP) + RACK_GAP;
    }
    const width = columns * (CELL + GAP) - GAP;
    aisles.push({ name, x, width });
    x += width + AISLE_GAP;
    height = Math.max(height, y);
  }
  return { width: Math.max(0, x - AISLE_GAP), height, aisles, cells, noAisle };
}
