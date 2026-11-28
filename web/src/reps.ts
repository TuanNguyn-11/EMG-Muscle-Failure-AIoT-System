// Đếm lần tập từ chuỗi góc khuỷu: một lần = rời vùng nghỉ, gập lên, quay về vùng nghỉ.
// Ngưỡng mặc định (như ngưỡng MATLAB); người dùng chỉnh min/good trong Cài đặt → Hiệu chuẩn.
export const REST_ANGLE = 30; // ≤ 30° coi là tay duỗi / nghỉ
export const MIN_PEAK = 45;   // gập chưa tới 45° thì không tính là một lần tập
export const GOOD_PEAK = 120; // đỉnh ≥ 120° = đủ biên độ = tập chuẩn

export interface RepThresholds {
  min: number;  // góc tối thiểu để tính là một lần tập
  good: number; // góc đỉnh để tính là chuẩn
}

export type RepResult = 'good' | 'bad';

export class RepCounter {
  good = 0;
  bad = 0;
  private active = false;
  private peak = 0;

  constructor(private t: RepThresholds = { min: MIN_PEAK, good: GOOD_PEAK }) {}

  /** Đổi ngưỡng (áp dụng từ lần tập kế tiếp). Vùng nghỉ luôn dưới ngưỡng tối thiểu ít nhất 10°. */
  setThresholds(t: RepThresholds): void {
    this.t = t;
  }

  private get rest() {
    return Math.min(REST_ANGLE, this.t.min - 10);
  }

  /** Trả về kết quả khi một lần tập vừa kết thúc, ngược lại null. */
  push(angle: number): RepResult | null {
    if (!this.active) {
      if (angle >= this.t.min) {
        this.active = true;
        this.peak = angle;
      }
      return null;
    }
    this.peak = Math.max(this.peak, angle);
    if (angle > this.rest) return null;
    this.active = false;
    const r: RepResult = this.peak >= this.t.good ? 'good' : 'bad';
    this[r]++;
    return r;
  }

  reset(): void {
    this.good = this.bad = this.peak = 0;
    this.active = false;
  }
}
