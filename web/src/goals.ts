// Mục tiêu tập và tiến độ (hàm thuần — có unit test). Chỉ tính buổi thật đã kết thúc, không tính buổi Giả.
import type { SetResult } from './workout';

export interface Goals {
  perWeek?: number;        // số buổi mỗi tuần
  sets?: number;           // số set mỗi buổi
  reps?: number;           // số rep (chuẩn) mỗi set
  targetKg?: number;       // mức tạ mục tiêu
  targetGoodReps?: number; // ... với ít nhất ngần này rep chuẩn trong một set
  deadline?: number;       // hạn (epoch ms, cuối ngày)
  setBy?: string;          // uid người đặt (học viên hoặc HLV)
}

export interface GoalWorkout {
  startedAt: number;
  endedAt?: number;
  fake: boolean;
  sets: SetResult[];
}

const DAY = 86_400_000;

/** 0h thứ Hai của tuần chứa t (giờ máy). */
export function weekStart(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

export interface Progress {
  week?: { done: number; target: number };
  session?: { sets: number; target: number; reps: number; setsHit: number; at: number } | { target: number; reps: number; none: true };
  weight?: { reached: boolean; reachedAt?: number; bestKg?: number; daysLeft?: number; overdue: boolean };
}

export function progress(g: Goals, workouts: GoalWorkout[], now: number): Progress {
  const real = workouts.filter((w) => !w.fake && w.endedAt !== undefined).sort((a, b) => a.startedAt - b.startedAt);
  const p: Progress = {};

  if (g.perWeek) {
    const from = weekStart(now);
    p.week = { done: real.filter((w) => w.startedAt >= from).length, target: g.perWeek };
  }

  if (g.sets && g.reps) {
    const last = real[real.length - 1];
    p.session = last
      ? { sets: last.sets.length, target: g.sets, reps: g.reps, setsHit: last.sets.filter((s) => s.good >= g.reps!).length, at: last.startedAt }
      : { target: g.sets, reps: g.reps, none: true };
  }

  if (g.targetKg) {
    const need = g.targetGoodReps ?? 1;
    const hit = real.flatMap((w) => w.sets).filter((s) => s.weightKg >= g.targetKg! && s.good >= need).sort((a, b) => a.startedAt - b.startedAt)[0];
    const qualified = real.flatMap((w) => w.sets).filter((s) => s.good >= need).map((s) => s.weightKg);
    const daysLeft = g.deadline !== undefined ? Math.ceil((g.deadline - now) / DAY) : undefined;
    p.weight = {
      reached: Boolean(hit),
      ...(hit && { reachedAt: hit.startedAt }),
      ...(qualified.length && { bestKg: Math.max(...qualified) }),
      ...(daysLeft !== undefined && { daysLeft }),
      overdue: !hit && daysLeft !== undefined && daysLeft < 0,
    };
  }
  return p;
}
