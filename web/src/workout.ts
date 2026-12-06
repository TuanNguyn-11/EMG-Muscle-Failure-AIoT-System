// Kết quả set và tổng kết buổi tập (hàm thuần — có unit test).

export interface SetResult {
  startedAt: number;
  endedAt: number;
  weightKg: number;
  reps: number;
  good: number;
  bad: number;
  failure: boolean;
  failureAt?: number;
}

export interface Summary {
  sets: number;
  reps: number;
  good: number;
  bad: number;
  volumeKg: number;      // Σ số kí × rep chuẩn
  goodRatio: number;     // rep chuẩn / tổng rep (0 nếu chưa có rep)
  reachedFailure: boolean;
  effective: boolean;    // SPEC v2: tỷ lệ chuẩn ≥ ngưỡng VÀ có chạm thất bại cơ
}

export function summarize(sets: SetResult[], goodRatioMin: number): Summary {
  const sum = (f: (s: SetResult) => number) => sets.reduce((a, s) => a + f(s), 0);
  const reps = sum((s) => s.reps);
  const good = sum((s) => s.good);
  const goodRatio = reps ? good / reps : 0;
  const reachedFailure = sets.some((s) => s.failure);
  return {
    sets: sets.length,
    reps,
    good,
    bad: sum((s) => s.bad),
    volumeKg: Math.round(sum((s) => s.weightKg * s.good) * 100) / 100,
    goodRatio: Math.round(goodRatio * 1000) / 1000,
    reachedFailure,
    effective: reps > 0 && goodRatio >= goodRatioMin && reachedFailure,
  };
}

export type Unit = 'kg' | 'lb';
const LB = 0.45359237;
/** Số người dùng nhập (theo đơn vị đang chọn) → kg, làm tròn 0.01 kg. */
export const toKg = (value: number, unit: Unit) => Math.round((unit === 'lb' ? value * LB : value) * 100) / 100;
export const fromKg = (kg: number, unit: Unit) => Math.round((unit === 'lb' ? kg / LB : kg) * 10) / 10;

/** Đọc ô số kí: chấp nhận dấu phẩy thập phân; trả về null nếu không hợp lệ. */
export function parseWeight(text: string): number | null {
  const v = Number(text.trim().replace(',', '.'));
  return Number.isFinite(v) && v > 0 && v <= 500 ? v : null;
}

/** mm:ss (hoặc h:mm:ss) cho đồng hồ set/nghỉ. */
export function clock(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
