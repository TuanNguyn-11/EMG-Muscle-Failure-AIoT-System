// Lời khuyên sau buổi tập: bảng luật cố định (SPEC v2: không dùng LLM). Hàm thuần — có unit test.
// ponytail: ngưỡng trong bảng (6 rep, 3 set, 10%) là quy ước của nhóm, chưa kiểm chứng; chỉnh ở đây khi có số liệu.
import type { SetResult, Summary } from './workout';

export interface Advice {
  id: string;
  text: string;
}

export const MIN_SETS = 3;            // ít hơn ⇒ khuyên tập thêm set
export const EARLY_FAILURE_REPS = 6;  // thất bại cơ ở set 1 khi chưa được ngần này rep chuẩn ⇒ tạ quá nặng

/** Danh sách lời khuyên, cái quan trọng nhất đứng đầu (id của nó lưu vào summary.adviceId). */
export function advise(summary: Summary, sets: SetResult[], goodRatioMin: number, prevVolumeKg?: number): Advice[] {
  const out: Advice[] = [];
  const pct = (x: number) => `${Math.round(x * 100)}%`;

  if (summary.reps === 0) {
    return [{ id: 'no-reps', text: 'Chưa ghi nhận lần tập nào. Kiểm tra thiết bị đã bật và đeo đúng chỗ, rồi gập khuỷu quá 45° mỗi lần.' }];
  }

  const first = sets[0];
  const earlyFailure = first !== undefined && first.failure && first.good < EARLY_FAILURE_REPS;

  if (earlyFailure) {
    out.push({ id: 'too-heavy', text: `Thất bại cơ ngay set 1 khi mới được ${first!.good} rep chuẩn: tạ đang quá nặng. Buổi sau giảm 1–2 kg để tập đủ biên độ.` });
  } else if (summary.goodRatio < goodRatioMin) {
    out.push({ id: 'form', text: `Chỉ ${pct(summary.goodRatio)} rep đạt chuẩn (cần ${pct(goodRatioMin)}). Gập hết tầm tới ≥ 120° mỗi lần; nếu không làm được thì giảm tạ hoặc tập chậm lại.` });
  }

  if (!summary.reachedFailure && summary.goodRatio >= goodRatioMin) {
    out.push({ id: 'no-failure', text: 'Chưa tập tới thất bại cơ nên kích thích cơ chưa đủ. Buổi sau tăng 1–2 kg hoặc ở set cuối tập tới khi web báo thất bại cơ.' });
  }

  if (summary.effective) {
    out.push({ id: 'effective', text: `Buổi tập hiệu quả: ${pct(summary.goodRatio)} rep chuẩn và đã chạm thất bại cơ. Giữ mức tạ này; khi dễ dàng làm lại được thì tăng khoảng 2,5–5%.` });
  }

  if (summary.sets < MIN_SETS) {
    out.push({ id: 'few-sets', text: `Mới có ${summary.sets} set. Nên tập ít nhất ${MIN_SETS} set, nghỉ 1–2 phút giữa các set.` });
  }

  if (prevVolumeKg !== undefined && prevVolumeKg > 0 && summary.volumeKg < prevVolumeKg * 0.9) {
    out.push({ id: 'volume-down', text: `Khối lượng giảm ${pct(1 - summary.volumeKg / prevVolumeKg)} so với buổi trước. Nếu do mệt, hãy nghỉ đủ giấc và ăn đủ đạm trước buổi tới.` });
  }

  return out;
}
