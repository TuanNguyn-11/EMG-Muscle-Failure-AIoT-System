// Số liệu cho Trang chủ (hàm thuần — có unit test). Chỉ dùng buổi thật đã kết thúc.
import { weekStart } from './goals';
import type { Summary } from './workout';

export interface StatWorkout {
  startedAt: number;
  endedAt?: number;
  fake: boolean;
  summary: Summary;
}

const DAY = 86_400_000;
const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

export const realDone = (ws: StatWorkout[]) => ws.filter((w) => !w.fake && w.endedAt !== undefined);

/** Số ngày tập liên tiếp tính tới hôm nay (hôm nay chưa tập thì tính tới hôm qua). */
export function streak(ws: StatWorkout[], now: number): number {
  const days = new Set(realDone(ws).map((w) => dayKey(w.startedAt)));
  let t = now;
  if (!days.has(dayKey(t))) t -= DAY;
  let n = 0;
  while (days.has(dayKey(t))) {
    n++;
    t -= DAY;
  }
  return n;
}

/** Khối lượng (kg × rep chuẩn) của n tuần gần nhất, tuần cũ trước; tuần cuối là tuần hiện tại. */
export function weeklyVolume(ws: StatWorkout[], now: number, n = 8): { start: number; volumeKg: number; sessions: number }[] {
  const cur = weekStart(now);
  // lùi theo lịch (setDate) chứ không trừ 7×24h, để đúng cả khi đổi giờ mùa hè
  const starts = Array.from({ length: n }, (_, i) => {
    const d = new Date(cur);
    d.setDate(d.getDate() - 7 * (n - 1 - i));
    return d.getTime();
  });
  const out = starts.map((start) => ({ start, volumeKg: 0, sessions: 0 }));
  for (const w of realDone(ws)) {
    const i = starts.findIndex((s, k) => w.startedAt >= s && (k === n - 1 || w.startedAt < starts[k + 1]!));
    if (i < 0) continue;
    out[i]!.volumeKg += w.summary.volumeKg;
    out[i]!.sessions++;
  }
  out.forEach((o) => (o.volumeKg = Math.round(o.volumeKg * 10) / 10));
  return out;
}

/** Tổng của tuần hiện tại. */
export function thisWeek(ws: StatWorkout[], now: number) {
  const from = weekStart(now);
  const w = realDone(ws).filter((x) => x.startedAt >= from);
  return {
    sessions: w.length,
    sets: w.reduce((a, x) => a + x.summary.sets, 0),
    volumeKg: Math.round(w.reduce((a, x) => a + x.summary.volumeKg, 0) * 10) / 10,
  };
}
