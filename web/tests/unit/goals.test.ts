import { describe, expect, it } from 'vitest';
import { progress, weekStart, type GoalWorkout } from '../../src/goals';
import type { SetResult } from '../../src/workout';

const at = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).getTime();
const set = (start: number, o: Partial<SetResult> = {}): SetResult => ({ startedAt: start, endedAt: start + 1, weightKg: 8, reps: 10, good: 10, bad: 0, failure: false, ...o });
const w = (start: number, sets: Partial<SetResult>[], o: Partial<GoalWorkout> = {}): GoalWorkout =>
  ({ startedAt: start, endedAt: start + 600_000, fake: false, sets: sets.map((s, i) => set(start + i * 1000, s)), ...o });

describe('weekStart', () => {
  it('về 0h thứ Hai, kể cả khi đang là Chủ nhật', () => {
    expect(weekStart(at(2026, 11, 28))).toBe(new Date(2026, 10, 23).getTime()); // thứ Bảy → thứ Hai 23/11
    expect(weekStart(at(2026, 11, 29))).toBe(new Date(2026, 10, 23).getTime()); // Chủ nhật vẫn thuộc tuần đó
    expect(weekStart(at(2026, 11, 30))).toBe(new Date(2026, 10, 30).getTime()); // thứ Hai mới
  });
});

describe('progress', () => {
  const now = at(2026, 11, 28, 18);

  it('đếm buổi thật đã kết thúc trong tuần; bỏ buổi Giả và buổi dở', () => {
    const ws = [
      w(at(2026, 11, 24), [{}]), w(at(2026, 11, 26), [{}]),
      w(at(2026, 11, 27), [{}], { fake: true }), w(at(2026, 11, 28), [{}], { endedAt: undefined }),
      w(at(2026, 11, 20), [{}]), // tuần trước
    ];
    expect(progress({ perWeek: 3 }, ws, now).week).toEqual({ done: 2, target: 3 });
  });

  it('set × rep: xét buổi thật gần nhất, đếm set đạt đủ rep chuẩn', () => {
    const p = progress({ sets: 3, reps: 10 }, [w(at(2026, 11, 20), [{}, {}, {}]), w(at(2026, 11, 26), [{ good: 10 }, { good: 8 }])], now);
    expect(p.session).toMatchObject({ sets: 2, target: 3, setsHit: 1 });
    expect(progress({ sets: 3, reps: 10 }, [], now).session).toMatchObject({ none: true });
  });

  it('mức tạ: đạt khi có set ≥ số kí với đủ rep chuẩn; báo mức tốt nhất và số ngày còn lại', () => {
    const ws = [w(at(2026, 11, 20), [{ weightKg: 8, good: 9 }]), w(at(2026, 11, 26), [{ weightKg: 10, good: 6 }])];
    const notYet = progress({ targetKg: 10, targetGoodReps: 8, deadline: at(2026, 12, 5, 23) }, ws, now).weight!;
    expect(notYet).toMatchObject({ reached: false, bestKg: 8, daysLeft: 8, overdue: false });
    const done = progress({ targetKg: 10, targetGoodReps: 6 }, ws, now).weight!;
    expect(done).toMatchObject({ reached: true, reachedAt: at(2026, 11, 26) });
  });

  it('quá hạn mà chưa đạt', () => {
    expect(progress({ targetKg: 20, deadline: at(2026, 11, 1) }, [], now).weight).toMatchObject({ reached: false, overdue: true });
  });
});
