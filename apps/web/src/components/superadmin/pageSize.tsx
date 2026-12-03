import React, { useState } from 'react';

/**
 * Rows per page for the Super Admin tables, remembered per table on this
 * browser. Eight rows made the device list 37 pages long.
 */

const OPTIONS = [8, 25, 50, 100];

export function usePageSize(table: string, fallback = 25): [number, (n: number) => void] {
  const key = `r365-admin-rows-${table}`;
  const [size, setSize] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem(key));
      return OPTIONS.includes(v) ? v : fallback;
    } catch { return fallback; }
  });
  const set = (n: number) => {
    setSize(n);
    try { localStorage.setItem(key, String(n)); } catch { /* private window */ }
  };
  return [size, set];
}

export const PageSizeSelect: React.FC<{ value: number; onChange: (n: number) => void }> = ({ value, onChange }) => (
  <label className="flex items-center gap-2 text-sm text-[rgba(17,19,21,0.6)]">
    Rows
    <select
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="h-8 rounded-[4px] border border-[rgba(26,29,33,0.3)] bg-white px-2 text-sm text-[#111315]"
    >
      {OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
    </select>
  </label>
);
