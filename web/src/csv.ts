// Xuất lịch sử tập ra CSV (mỗi set một dòng). Hàm thuần — có unit test.
import type { SetResult } from './workout';

export interface CsvWorkout {
  startedAt: number;
  endedAt?: number;
  fake: boolean;
  sets?: Record<string, SetResult>;
}

const HEADER = ['Mã buổi', 'Ngày', 'Giờ bắt đầu buổi', 'Dữ liệu giả', 'Set', 'Số kí (kg)', 'Rep', 'Rep chuẩn', 'Rep không chuẩn', 'Thất bại cơ', 'Thời lượng set (giây)'];

/** Ô CSV: bọc ngoặc kép khi có dấu phẩy, ngoặc kép hoặc xuống dòng (RFC 4180). */
const cell = (v: string | number) => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const hm = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function toCsv(workouts: Record<string, CsvWorkout>): string {
  const lines = [HEADER.map(cell).join(',')];
  const sorted = Object.entries(workouts).sort(([, a], [, b]) => a.startedAt - b.startedAt);
  for (const [id, w] of sorted) {
    const sets = Object.values(w.sets ?? {}).sort((a, b) => a.startedAt - b.startedAt);
    sets.forEach((s, i) =>
      lines.push(
        [id, ymd(w.startedAt), hm(w.startedAt), w.fake ? 'có' : 'không', i + 1, s.weightKg, s.reps, s.good, s.bad,
          s.failure ? 'có' : 'không', Math.round((s.endedAt - s.startedAt) / 1000)].map(cell).join(','),
      ),
    );
  }
  // BOM để Excel nhận đúng UTF-8 (tiếng Việt có dấu); CRLF theo chuẩn CSV
  return '﻿' + lines.join('\r\n') + '\r\n';
}
