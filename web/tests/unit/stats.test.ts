import { describe, expect, it } from 'vitest';
import { streak, thisWeek, weeklyVolume, type StatWorkout } from '../../src/stats';
import { summarize } from '../../src/workout';

const at = (m: number, d: number, h = 10) => new Date(2026, m - 1, d, h).getTime();
const w = (t: number, volumeSets: [number, number][] = [[8, 10]], o: Partial<StatWorkout> = {}): StatWorkout => {
  const sets = volumeSets.map(([kg, good], i) => ({ startedAt: t + i, endedAt: t + i + 1, weightKg: kg, reps: good, good, bad: 0, failure: false }));
  return { startedAt: t, endedAt: t + 1000, fake: false, summary: summarize(sets, 0.8), ...o };
};
const now = at(11, 28, 18); // thứ Bảy

describe('streak', () => {
  it('đếm ngày liên tiếp tới hôm nay', () => {
    expect(streak([w(at(11, 26)), w(at(11, 27)), w(at(11, 28)), w(at(11, 24))], now)).toBe(3);
  });
  it('hôm nay chưa tập thì tính tới hôm qua; hai buổi cùng ngày tính một', () => {
    expect(streak([w(at(11, 27)), w(at(11, 27, 19)), w(at(11, 26))], now)).toBe(2);
  });
  it('bỏ buổi Giả và buổi dở; đứt quãng thì 0', () => {
    expect(streak([w(at(11, 28), undefined, { fake: true }), w(at(11, 27), undefined, { endedAt: undefined })], now)).toBe(0);
    expect(streak([w(at(11, 25))], now)).toBe(0);
  });
});

describe('weeklyVolume', () => {
  it('8 tuần, tuần cũ trước, cộng khối lượng theo tuần thứ Hai–Chủ nhật', () => {
    const r = weeklyVolume([w(at(11, 23), [[10, 10]]), w(at(11, 28), [[8, 5]]), w(at(11, 22), [[6, 10]]), w(at(9, 1))], now);
    expect(r).toHaveLength(8);
    expect(r[7]).toMatchObject({ start: new Date(2026, 10, 23).getTime(), volumeKg: 140, sessions: 2 });
    expect(r[6]).toMatchObject({ volumeKg: 60, sessions: 1 }); // Chủ nhật 22/11 thuộc tuần trước
    expect(r.reduce((a, x) => a + x.sessions, 0)).toBe(3); // buổi 1/9 nằm ngoài 8 tuần
  });
});

describe('thisWeek', () => {
  it('tổng buổi, set, khối lượng tuần này', () => {
    expect(thisWeek([w(at(11, 23), [[10, 10], [10, 8]]), w(at(11, 20))], now)).toEqual({ sessions: 1, sets: 2, volumeKg: 180 });
  });
});
