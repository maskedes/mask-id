'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

interface DatePickerProps {
  id: string;
  value: string; // YYYY-MM-DD or ''
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  autoComplete?: string;
  required?: boolean;
}

function parse(value: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function iso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Custom M-ID calendar date picker (no native/OS calendar).
 * The value is always an ISO YYYY-MM-DD string, same contract as
 * <input type="date">, so existing validation in lib/birth-date.ts applies.
 */
export default function DatePicker({ id, value, onChange, min, max, autoComplete, required }: DatePickerProps) {
  const selected = parse(value);
  const maxParts = max ? parse(max) : null;
  const minYear = min ? (parse(min)?.y ?? 1) : 1;
  const maxYear = maxParts ? maxParts.y : new Date().getUTCFullYear();

  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(selected?.y ?? maxYear);
  const [viewMonth, setViewMonth] = useState(selected?.m ?? 1);
  const [yearText, setYearText] = useState(String(selected?.y ?? maxYear));
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const base = selected ?? { y: maxYear, m: maxParts?.m ?? 1, d: 1 };
    setViewYear(base.y);
    setViewMonth(base.m);
    setYearText(String(base.y).padStart(4, '0'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const monthName = useMemo(
    () => new Date(Date.UTC(viewYear, viewMonth - 1, 1)).toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' }),
    [viewYear, viewMonth],
  );
  const weekdays = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
    // 2024-01-01 was a Monday; build Mon..Sun headers from that week.
    return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2024, 0, 1 + i))));
  }, []);

  const cells = useMemo(() => {
    const firstWeekday = (new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay() + 6) % 7; // Mon=0
    const total = daysInMonth(viewYear, viewMonth);
    const list: Array<{ day: number; iso: string; disabled: boolean; isSelected: boolean; isToday: boolean } | null> = [];
    for (let i = 0; i < firstWeekday; i++) list.push(null);
    const todayIso = new Date().toISOString().slice(0, 10);
    for (let d = 1; d <= total; d++) {
      const cellIso = iso(viewYear, viewMonth, d);
      list.push({
        day: d,
        iso: cellIso,
        disabled: Boolean((min && cellIso < min) || (max && cellIso > max)),
        isSelected: value === cellIso,
        isToday: cellIso === todayIso,
      });
    }
    return list;
  }, [viewYear, viewMonth, value, min, max]);

  function shiftMonth(delta: number) {
    let y = viewYear;
    let m = viewMonth + delta;
    if (m < 1) { m = 12; y -= 1; }
    if (m > 12) { m = 1; y += 1; }
    if (y < minYear || y > maxYear) return;
    setViewYear(y);
    setViewMonth(m);
    setYearText(String(y).padStart(4, '0'));
  }

  function applyYear() {
    const y = Number.parseInt(yearText, 10);
    if (!Number.isInteger(y) || y < minYear || y > maxYear) {
      setYearText(String(viewYear).padStart(4, '0'));
      return;
    }
    setViewYear(y);
  }

  const display = selected
    ? new Date(Date.UTC(selected.y, selected.m - 1, selected.d)).toLocaleDateString(undefined, {
        day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
      })
    : 'Select date';

  return (
    <div className="date-picker" ref={rootRef}>
      <button
        id={id}
        type="button"
        className="date-picker-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-autocomplete={autoComplete}
      >
        <span>{display}</span>
        <span aria-hidden="true">📅</span>
      </button>
      {required && <input type="hidden" value={value} readOnly />}
      {open && (
        <div className="date-picker-popover" role="dialog" aria-label="Choose a date">
          <div className="date-picker-head">
            <button type="button" className="secondary" onClick={() => shiftMonth(-1)} aria-label="Previous month">‹</button>
            <div className="date-picker-title">
              <select
                aria-label="Month"
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
              >
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>
                    {new Date(Date.UTC(2024, i, 1)).toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' })}
                  </option>
                ))}
              </select>
              <input
                aria-label="Year"
                inputMode="numeric"
                value={yearText}
                onChange={(e) => setYearText(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                onBlur={applyYear}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyYear(); } }}
              />
            </div>
            <button type="button" className="secondary" onClick={() => shiftMonth(1)} aria-label="Next month">›</button>
          </div>
          <p className="muted" style={{ margin: '2px 0 6px' }}>{monthName} {String(viewYear).padStart(4, '0')}</p>
          <div className="date-picker-weekdays">
            {weekdays.map((day, i) => <span key={i}>{day}</span>)}
          </div>
          <div className="date-picker-grid">
            {cells.map((cell, i) =>
              cell === null ? (
                <span key={i} className="date-picker-cell empty" />
              ) : (
                <button
                  key={cell.iso}
                  type="button"
                  disabled={cell.disabled}
                  className={`date-picker-cell${cell.isSelected ? ' selected' : ''}${cell.isToday ? ' today' : ''}`}
                  onClick={() => { onChange(cell.iso); setOpen(false); }}
                >
                  {cell.day}
                </button>
              ),
            )}
          </div>
          <div className="date-picker-foot">
            <button
              type="button"
              className="link-button"
              onClick={() => { onChange(''); setOpen(false); }}
            >
              Clear
            </button>
            <button type="button" className="link-button" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
