import { describe, expect, it } from 'vitest';
import { clock, fromKg, parseWeight, summarize, toKg, type SetResult } from '../../src/workout';

const set = (o: Partial<SetResult>): SetResult => ({ startedAt: 0, endedAt: 1, weightKg: 8, reps: 10, good: 9, bad: 1, failure: false, ...o });

describe('summarize', () => {
  it('cộng dồn set, khối lượng theo rep chuẩn, tỷ lệ chuẩn', () => {
    const s = summarize([set({}), set({ weightKg: 10, reps: 8, good: 6, bad: 2, failure: true })], 0.8);
    expect(s).toMatchObject({ sets: 2, reps: 18, good: 15, bad: 3, volumeKg: 8 * 9 + 10 * 6, reachedFailure: true });
    expect(s.goodRatio).toBeCloseTo(15 / 18, 3);
  });
  it('hiệu quả khi tỷ lệ chuẩn đạt VÀ có thất bại cơ', () => {
    expect(summarize([set({ failure: true })], 0.8).effective).toBe(true); // 90%, có thất bại cơ
    expect(summarize([set({})], 0.8).effective).toBe(false); // chưa chạm thất bại cơ
    expect(summarize([set({ good: 5, bad: 5, failure: true })], 0.8).effective).toBe(false); // 50%
  });
  it('buổi không có rep: tỷ lệ 0, không hiệu quả', () => {
    expect(summarize([], 0.8)).toMatchObject({ sets: 0, reps: 0, goodRatio: 0, effective: false });
    expect(summarize([set({ reps: 0, good: 0, bad: 0, failure: true })], 0.8).effective).toBe(false);
  });
});

describe('đơn vị và nhập số kí', () => {
  it('đổi lb ↔ kg', () => {
    expect(toKg(10, 'kg')).toBe(10);
    expect(toKg(20, 'lb')).toBe(9.07);
    expect(fromKg(9.07, 'lb')).toBe(20);
  });
  it('chấp nhận dấu phẩy, chặn số ≤ 0, rỗng, quá lớn', () => {
    expect(parseWeight('7,5')).toBe(7.5);
    expect(parseWeight(' 12 ')).toBe(12);
    expect(parseWeight('0')).toBeNull();
    expect(parseWeight('')).toBeNull();
    expect(parseWeight('abc')).toBeNull();
    expect(parseWeight('900')).toBeNull();
  });
});

describe('clock', () => {
  it('mm:ss và h:mm:ss', () => {
    expect(clock(65_000)).toBe('01:05');
    expect(clock(3_725_000)).toBe('1:02:05');
    expect(clock(-5)).toBe('00:00');
  });
});
