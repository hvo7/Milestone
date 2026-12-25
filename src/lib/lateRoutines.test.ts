/**
 * A missed routine stays on Today, counted in days late, until it is done.
 * Aug 2026: the 1st, 8th, 15th and 22nd are Saturdays (weekly tasks' due day).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useQuestStore, dateKey, logicalDateKey, logicalDayStart, daysLate, lateSince, onToday } from '../store';
import { showsOnDay } from './today';
import { recurringDates } from './recurringDates';
import type { Routine, System } from '../types';

const at = (d: number, h = 12, m = 7) => new Date(2026, m, d, h);
const task = (over: Partial<Routine> = {}): Routine => ({
  id: 'r', title: 'Finances', recurring: 'weekly', completed: false, trackedToday: false, streak: 3,
  lastResetAt: at(2).toISOString(), ...over,
});
const seed = (r: Routine, systems: System[] = []) => useQuestStore.setState({
  questlines: [], systems, routines: [r], completionLog: {}, taskHistory: {}, todoOrder: {}, anchorSystemRetired: true,
});
const store = () => useQuestStore.getState();
const read = () => store().routines[0];
const shown = () => showsOnDay(read(), logicalDateKey(), logicalDayStart());
/** Open the app on this day, which runs the daily reset. */
const open = (d: number, h = 12, m = 7) => { vi.setSystemTime(at(d, h, m)); store().checkAndResetRecurring(); };
const state = () => ({ shown: shown(), late: daysLate(read()) });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('a missed weekly routine', () => {
  it('stays on Today and counts up until it is done, then returns on its next due day', () => {
    seed(task());
    open(7);  expect(state()).toEqual({ shown: false, late: 0 });
    open(8);  expect(state()).toEqual({ shown: true, late: 0 });
    open(9);  expect(state()).toEqual({ shown: true, late: 1 });
    expect(onToday(read())).toBe(true);
    expect(read().streak).toBe(0);
    open(11); expect(state()).toEqual({ shown: true, late: 3 });

    store().toggleRoutine('r');
    expect(recurringDates(read(), new Date(), lateSince(read()))).toEqual({ current: null, next: '2026-08-15' });
    store().checkAndResetRecurring();                 // the clock ticks again the same day
    expect(read().completed).toBe(true);
    expect(state()).toEqual({ shown: true, late: 0 });

    open(12); expect(state()).toEqual({ shown: false, late: 0 });
    expect(read()).toMatchObject({ completed: false, streak: 1 });
    open(15); expect(state()).toEqual({ shown: true, late: 0 });
  });

  it('keeps counting from the first miss across several weeks', () => {
    seed(task());
    open(20);
    expect(state()).toEqual({ shown: true, late: 12 });
  });

  it('counts the late day from the reset hour, not midnight', () => {
    seed(task());
    open(9, 1); expect(daysLate(read())).toBe(0);
    open(9, 3); expect(daysLate(read())).toBe(1);
  });

  it('comes back late if it is unchecked again', () => {
    seed(task());
    open(10); store().toggleRoutine('r'); store().toggleRoutine('r');
    expect(state()).toEqual({ shown: true, late: 2 });
  });

  it('keeps the steps already ticked', () => {
    seed(task({ subtasks: [{ id: 's', title: 'Budget', completed: true }, { id: 't', title: 'Bills', completed: false }] }));
    open(10);
    expect(daysLate(read())).toBe(2);
    expect(read().subtasks!.map(s => s.completed)).toEqual([true, false]);
  });

  it('is not late when it was done on time', () => {
    seed(task());
    open(8); store().toggleRoutine('r');
    open(9);
    expect(state()).toEqual({ shown: false, late: 0 });
    expect(read().streak).toBe(4);
  });
});

describe('letting a missed routine go', () => {
  it('skipping on the due day excuses it', () => {
    seed(task());
    open(8); store().skipRoutine('r');
    open(9);
    expect(state()).toEqual({ shown: false, late: 0 });
    expect(read().streak).toBe(3);
  });

  it('skipping once late drops it from the next day', () => {
    seed(task());
    open(10); store().skipRoutine('r'); store().checkAndResetRecurring();
    expect(shown()).toBe(true);                       // listed as skipped today
    open(11);
    expect(state()).toEqual({ shown: false, late: 0 });
    open(15); expect(shown()).toBe(true);
  });

  it('a skip earlier in the cycle does not excuse the due day', () => {
    seed(task());
    open(5); store().skipRoutine('r');
    open(9);
    expect(daysLate(read())).toBe(1);
    expect(read().streak).toBe(3);
  });

  it('taken off Today or archived, it rolls over unseen', () => {
    seed(task({ offToday: true }));
    open(12); expect(state()).toEqual({ shown: false, late: 0 });
    seed(task({ systemIds: ['s'] }), [{ id: 's', title: 'S', hidden: true } as System]);
    open(12); expect(daysLate(read())).toBe(0);
  });
});

describe('other cadences', () => {
  it('an interval keeps its rhythm after a late finish', () => {
    // Every 7 days, due Friday the 7th.
    seed(task({ intervalDays: 7, lastResetAt: at(1).toISOString() }));
    open(10); expect(state()).toEqual({ shown: true, late: 3 });
    expect(recurringDates(read(), new Date(), lateSince(read()))).toEqual({ current: '2026-08-07', next: '2026-08-14' });
    store().toggleRoutine('r');
    open(11); expect(shown()).toBe(false);
    open(14); expect(state()).toEqual({ shown: true, late: 0 });
  });

  it('a 30-day monthly task carries over too', () => {
    seed(task({ recurring: 'monthly', lastResetAt: at(5, 12, 6).toISOString() }));   // due Aug 4
    open(4, 15); expect(state()).toEqual({ shown: true, late: 0 });
    open(6);     expect(state()).toEqual({ shown: true, late: 2 });
    store().toggleRoutine('r');
    open(7);     expect(state()).toEqual({ shown: false, late: 0 });
    expect(dateKey(new Date(read().lastResetAt!))).toBe('2026-08-04');
  });

  const firstMonday = { recurring: 'monthly' as const, monthlyRule: { nth: 1 as const, kind: 'mon' as const } };  // Aug 3, Sep 7

  it('a calendar date carries over, past the next one if need be', () => {
    seed(task({ ...firstMonday, lastResetAt: at(20, 12, 6).toISOString() }));
    open(3); expect(state()).toEqual({ shown: true, late: 0 });
    open(5); expect(state()).toEqual({ shown: true, late: 2 });
    open(9, 12, 8); expect(daysLate(read())).toBe(37);
    store().toggleRoutine('r');
    expect(shown()).toBe(true);
    open(10, 12, 8); expect(state()).toEqual({ shown: false, late: 0 });
    expect(read().completed).toBe(false);
    open(5, 12, 9); expect(state()).toEqual({ shown: true, late: 0 });   // Oct 5
  });

  it('a calendar date missed while the app was closed is late when it opens', () => {
    seed(task({ ...firstMonday, lastResetAt: at(20, 12, 6).toISOString() }));
    open(6);
    expect(state()).toEqual({ shown: true, late: 3 });
  });

  it('a calendar task finished or skipped stays quiet until its next date', () => {
    for (const act of ['toggleRoutine', 'skipRoutine'] as const) {
      seed(task({ ...firstMonday, lastResetAt: at(20, 12, 6).toISOString() }));
      open(3); store()[act]('r');
      open(4); expect(state()).toEqual({ shown: false, late: 0 });
      open(20); expect(state()).toEqual({ shown: false, late: 0 });
    }
  });

  it('a calendar task created mid-month is not late', () => {
    seed(task({ ...firstMonday, lastResetAt: at(12).toISOString() }));
    open(20);
    expect(state()).toEqual({ shown: false, late: 0 });
  });

  it('dailies and counted goals start fresh as before', () => {
    seed(task({ recurring: 'daily' }));
    open(9); expect(daysLate(read())).toBe(0);
    seed(task({ target: 3, progress: 2 }));
    open(9);
    expect(daysLate(read())).toBe(0);
    expect(read().progress).toBe(0);
  });
});
