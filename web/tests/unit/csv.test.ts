import { describe, expect, it } from 'vitest';
import { toCsv } from '../../src/csv';

const t0 = new Date(2026, 10, 28, 9, 5).getTime();
const set = (start: number, extra = {}) => ({ startedAt: start, endedAt: start + 42_000, weightKg: 8, reps: 10, good: 9, bad: 1, failure: false, ...extra });

describe('toCsv', () => {
  it('BOM + tiêu đề + mỗi set một dòng, buổi cũ trước, set theo thứ tự thời gian', () => {
    const csv = toCsv({
      w2: { startedAt: t0 + 86_400_000, fake: true, sets: { b: set(t0 + 86_400_000) } },
      w1: { startedAt: t0, fake: false, sets: { y: set(t0 + 100_000, { failure: true }), x: set(t0 + 1000) } },
    });
    expect(csv.startsWith('﻿')).toBe(true);
    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe('w1,2026-11-28,09:05,không,1,8,10,9,1,không,42');
    expect(lines[2]).toBe('w1,2026-11-28,09:05,không,2,8,10,9,1,có,42');
    expect(lines[3]).toMatch(/^w2,2026-11-29,09:05,có,1,/);
  });
  it('buổi chưa có set thì không sinh dòng; ô có dấu phẩy được bọc ngoặc kép', () => {
    expect(toCsv({ w: { startedAt: t0, fake: false } }).slice(1).trimEnd().split('\r\n')).toHaveLength(1);
    expect(toCsv({ 'a,b': { startedAt: t0, fake: false, sets: { s: set(t0) } } })).toContain('"a,b",');
  });
});
