'use client';

import { useState } from 'react';

export type SortDir = 'asc' | 'desc';
export type SortValue = string | number | boolean | null | undefined;

/** Click a column to sort ascending; click it again to flip. */
export function useSort<K extends string>(initialKey: K | null = null, initialDir: SortDir = 'asc') {
  const [sortKey, setSortKey] = useState<K | null>(initialKey);
  const [sortDir, setSortDir] = useState<SortDir>(initialDir);

  function toggleSort(key: K) {
    if (key === sortKey) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(key); setSortDir('asc'); }
  }

  return { sortKey, sortDir, toggleSort };
}

const collator = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' });

/** Sorts a copy of `rows` by the accessor for `key`. Empty values always go last. */
export function sortRows<T, K extends string>(
  rows: T[],
  key: K | null,
  dir: SortDir,
  accessors: Record<K, (row: T) => SortValue>,
): T[] {
  if (!key) return rows;
  const get = accessors[key];
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = get(a);
    const vb = get(b);
    const emptyA = va === null || va === undefined || va === '';
    const emptyB = vb === null || vb === undefined || vb === '';
    if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1;
    if (typeof va === 'string' && typeof vb === 'string') return sign * collator.compare(va, vb);
    return sign * (Number(va) - Number(vb));
  });
}

export function SortableHeader<K extends string>({
  label, sortKey, activeKey, dir, onSort, align = 'left', className = '', title,
}: {
  label: string;
  sortKey: K;
  activeKey: K | null;
  dir: SortDir;
  onSort: (key: K) => void;
  align?: 'left' | 'right';
  className?: string;
  title?: string;
}) {
  const active = sortKey === activeKey;
  return (
    <th
      className={`${align === 'right' ? 'text-right' : 'text-left'} text-sm font-bold text-slate-700 whitespace-nowrap ${className}`}
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      title={title}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 hover:text-indigo-600 transition-colors ${align === 'right' ? 'flex-row-reverse' : ''} ${active ? 'text-indigo-700' : ''}`}
      >
        {label}
        <span className={`text-[10px] leading-none ${active ? 'text-indigo-500' : 'text-slate-300'}`} aria-hidden>
          {active ? (dir === 'asc' ? '▲' : '▼') : '↕'}
        </span>
      </button>
    </th>
  );
}
