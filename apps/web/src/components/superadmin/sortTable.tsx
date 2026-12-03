import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';

/**
 * Click-to-sort for the Super Admin tables. A header click sorts by that
 * column ascending, a second click descending, a third returns to the
 * server's order. Empty values ('—', '', NaN, null) always sort last.
 */

export type SortDir = 'asc' | 'desc';
export type SortState<K extends string> = { key: K; dir: SortDir } | null;
type Value = string | number | null | undefined;

const isEmpty = (v: Value) =>
  v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v)) || (typeof v === 'string' && (v.trim() === '' || v === '—'));

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function useSort<T, K extends string>(rows: T[], accessors: Record<K, (row: T) => Value>) {
  const [sort, setSort] = useState<SortState<K>>(null);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const get = accessors[sort.key];
    const sign = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      const ea = isEmpty(va);
      const eb = isEmpty(vb);
      if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * sign;
      return collator.compare(String(va), String(vb)) * sign;
    });
    // accessors is a fresh object each render; the column functions are stable in meaning.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);
  const toggle = (key: K) =>
    setSort((s) => (!s || s.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : null));
  return { sorted, sort, toggle };
}

export function SortHeader<K extends string>({
  label, sortKey, sort, onSort, align = 'left',
}: { label: string; sortKey: K; sort: SortState<K>; onSort: (key: K) => void; align?: 'left' | 'center' }) {
  const active = sort?.key === sortKey;
  const Icon = !active ? ArrowUpDown : sort!.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={() => onSort(sortKey)}
      title={!active ? `Sort by ${label}` : sort!.dir === 'asc' ? 'Sorted ascending: click for descending' : 'Sorted descending: click to clear'}
      className={`inline-flex items-center gap-1 text-[12px] font-medium leading-[17px] hover:text-[#FF8A00] ${active ? 'text-[#FF8A00]' : 'text-[#111315]'} ${align === 'center' ? 'mx-auto' : ''}`}
    >
      {label}
      <Icon size={12} className={active ? '' : 'opacity-40'} />
    </button>
  );
}

/** Convenience: a <th> that holds a SortHeader. */
export function SortTh<K extends string>(props: { label: string; sortKey: K; sort: SortState<K>; onSort: (key: K) => void; align?: 'left' | 'center' }) {
  return (
    <th
      className={`px-6 ${props.align === 'center' ? 'text-center' : 'text-left'}`}
      aria-sort={props.sort?.key !== props.sortKey ? 'none' : props.sort.dir === 'asc' ? 'ascending' : 'descending'}
    >
      <SortHeader {...props} />
    </th>
  );
}

export default useSort;
