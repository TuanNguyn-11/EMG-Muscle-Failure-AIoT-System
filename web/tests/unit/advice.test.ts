import { describe, expect, it } from 'vitest';
import { advise } from '../../src/advice';
import { summarize, type SetResult } from '../../src/workout';

const set = (o: Partial<SetResult>): SetResult => ({ startedAt: 0, endedAt: 1, weightKg: 8, reps: 10, good: 9, bad: 1, failure: false, ...o });
const ids = (sets: SetResult[], prev?: number) => advise(summarize(sets, 0.8), sets, 0.8, prev).map((a) => a.id);

describe('advise', () => {
  it('không có rep: chỉ một lời khuyên kiểm tra thiết bị', () => {
    expect(ids([set({ reps: 0, good: 0, bad: 0 })])).toEqual(['no-reps']);
  });
  it('thất bại cơ sớm ở set 1 ⇒ tạ quá nặng đứng đầu', () => {
    expect(ids([set({ reps: 5, good: 4, bad: 1, failure: true })])[0]).toBe('too-heavy');
  });
  it('tỷ lệ chuẩn thấp ⇒ khuyên sửa biên độ', () => {
    expect(ids([set({ good: 5, bad: 5 }), set({}), set({ failure: true })])[0]).toBe('form'); // 23/30 ≈ 77%
  });
  it('chuẩn nhưng chưa thất bại cơ ⇒ tăng tạ', () => {
    expect(ids([set({}), set({}), set({})])).toEqual(['no-failure']);
  });
  it('hiệu quả đủ set ⇒ chỉ lời khen', () => {
    expect(ids([set({}), set({}), set({ failure: true })])).toEqual(['effective']);
  });
  it('ít set và khối lượng giảm >10% được nhắc thêm', () => {
    const r = ids([set({ failure: true })], 200); // khối lượng 72 kg so với 200
    expect(r).toEqual(['effective', 'few-sets', 'volume-down']);
  });
});
