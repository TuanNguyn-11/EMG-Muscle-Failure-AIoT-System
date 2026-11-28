// Tab Mục tiêu: thẻ tiến độ + form đặt mục tiêu. `owner` khác người đang đăng nhập = HLV đặt cho học viên (T18).
import { onValue, ref, set, type Unsubscribe } from 'firebase/database';
import { friendlyError } from './account';
import { db } from './firebase';
import { progress, type GoalWorkout, type Goals } from './goals';
import { getProfile, getUser } from './session';
import { fromKg, toKg, type SetResult } from './workout';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const dateFmt = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });

let owner: string | null = null;
let stops: Unsubscribe[] = [];
let goals: Goals | null | undefined; // undefined = đang tải
let workouts: GoalWorkout[] = [];
let filled = false; // đã đổ dữ liệu vào form chưa (tránh ghi đè chữ đang gõ)

const unit = () => getProfile()?.prefs?.unit ?? 'kg';
/** listener bị cắt (mất quyền): báo và để lần mở sau đăng ký lại */
const lost = () => {
  owner = null;
  $('gl-progress').innerHTML = '<p class="card placeholder">Không tải được mục tiêu. Kiểm tra kết nối hoặc quyền xem.</p>';
};

export function showGoals(viewing?: string) {
  const o = viewing ?? getUser()?.uid;
  if (!o) return;
  if (o !== owner) {
    stops.forEach((s) => s());
    owner = o;
    goals = undefined;
    workouts = [];
    filled = false;
    stops = [
      onValue(ref(db, `goals/${o}`), (s) => {
        goals = s.val();
        render();
      }, lost),
      onValue(ref(db, `workouts/${o}`), (s) => {
        const data = (s.val() ?? {}) as Record<string, { startedAt: number; endedAt?: number; fake: boolean; sets?: Record<string, SetResult> }>;
        workouts = Object.values(data).map((w) => ({ ...w, sets: Object.values(w.sets ?? {}) }));
        render();
      }, lost),
    ];
  }
  render();
}

const bar = (done: number, target: number) =>
  `<div class="goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${target}" aria-valuenow="${Math.min(done, target)}"><span style="width:${Math.min(100, (done / target) * 100)}%"></span></div>`;

function render() {
  if (goals === undefined) return;
  const g = goals ?? {};
  const u = unit();
  const p = progress(g, workouts, Date.now());
  const cards: string[] = [];

  if (p.week) {
    const ok = p.week.done >= p.week.target;
    cards.push(`<section class="card goal-card" data-ok="${ok}"><h3>Tuần này</h3>
      <p class="goal-big"><b>${p.week.done}</b>/${p.week.target} buổi</p>${bar(p.week.done, p.week.target)}
      <p class="hint">${ok ? 'Đã đủ số buổi tuần này.' : `Còn ${p.week.target - p.week.done} buổi để đạt mục tiêu tuần.`}</p></section>`);
  }
  if (p.session) {
    const s = p.session;
    cards.push('none' in s
      ? `<section class="card goal-card"><h3>Mỗi buổi: ${s.target} set × ${s.reps} rep chuẩn</h3><p class="hint">Chưa có buổi tập thật nào.</p></section>`
      : `<section class="card goal-card" data-ok="${s.setsHit >= s.target}"><h3>Mỗi buổi: ${s.target} set × ${s.reps} rep chuẩn</h3>
        <p class="goal-big"><b>${s.setsHit}</b>/${s.target} set đạt</p>${bar(s.setsHit, s.target)}
        <p class="hint">Buổi gần nhất (${dateFmt.format(s.at)}): ${s.sets} set, ${s.setsHit} set đủ ${s.reps} rep chuẩn.</p></section>`);
  }
  if (p.weight && g.targetKg) {
    const w = p.weight;
    const target = `${fromKg(g.targetKg, u)} ${u} × ${g.targetGoodReps ?? 1} rep chuẩn`;
    const status = w.reached
      ? `Đã đạt ngày ${dateFmt.format(w.reachedAt!)}.`
      : `${w.bestKg !== undefined ? `Tốt nhất: ${fromKg(w.bestKg, u)} ${u}. ` : 'Chưa có set nào đủ rep chuẩn. '}${w.daysLeft === undefined ? '' : w.overdue ? 'Đã quá hạn.' : `Còn ${w.daysLeft} ngày.`}`;
    cards.push(`<section class="card goal-card" data-ok="${w.reached}"${w.overdue ? ' data-late="true"' : ''}><h3>Mức tạ: ${target}</h3>
      <p class="goal-big">${w.reached ? '<b>Đã đạt</b>' : `<b>${w.bestKg !== undefined ? fromKg(w.bestKg, u) : 0}</b>/${fromKg(g.targetKg, u)} ${u}`}</p>
      ${w.reached ? bar(1, 1) : bar(w.bestKg ?? 0, g.targetKg)}<p class="hint">${status}</p></section>`);
  }
  $('gl-progress').innerHTML = cards.length ? cards.join('') : '<p class="card placeholder">Chưa đặt mục tiêu nào. Điền vào form bên dưới.</p>';

  const me = getUser()?.uid;
  const setBy = $('gl-setby');
  // học viên xem mục tiêu do HLV đặt; HLV đã có thanh "Đang xem dữ liệu của …" nên không cần dòng này
  setBy.hidden = owner !== me || !g.setBy || g.setBy === me;
  setBy.textContent = 'Mục tiêu do huấn luyện viên của bạn đặt.';

  $('gl-unit').textContent = u;
  if (!filled) {
    filled = true;
    const v = (id: string, x?: number) => ($<HTMLInputElement>(id).value = x === undefined ? '' : String(x));
    v('gl-week', g.perWeek);
    v('gl-sets', g.sets);
    v('gl-reps', g.reps);
    v('gl-kg', g.targetKg === undefined ? undefined : fromKg(g.targetKg, u));
    v('gl-goodreps', g.targetGoodReps);
    $<HTMLInputElement>('gl-deadline').value = g.deadline ? new Date(g.deadline - new Date(g.deadline).getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : '';
  }
}

/** Ô số nguyên/thập phân: rỗng → undefined; sai → NaN. */
function num(id: string, lo: number, hi: number, int = true): number | undefined {
  const raw = $<HTMLInputElement>(id).value.trim().replace(',', '.');
  if (!raw) return undefined;
  const x = Number(raw);
  return Number.isFinite(x) && x >= lo && x <= hi && (!int || Number.isInteger(x)) ? x : NaN;
}

$('gl-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const err = form.querySelector<HTMLElement>('.form-error')!, info = form.querySelector<HTMLElement>('.form-info')!;
  const fail = (t: string) => ((err.textContent = t), (err.hidden = false), (info.hidden = true));
  err.hidden = info.hidden = true;

  const perWeek = num('gl-week', 1, 14), sets = num('gl-sets', 1, 20), reps = num('gl-reps', 1, 100);
  const kg = num('gl-kg', 0.5, 1000, false), goodReps = num('gl-goodreps', 1, 100);
  const dl = $<HTMLInputElement>('gl-deadline').value;
  if (Number.isNaN(perWeek)) return fail('Số buổi mỗi tuần phải là số nguyên từ 1 đến 14.');
  if (Number.isNaN(sets) || Number.isNaN(reps)) return fail('Set phải từ 1 đến 20 và rep từ 1 đến 100 (số nguyên).');
  if ((sets === undefined) !== (reps === undefined)) return fail('Điền cả số set và số rep, hoặc để trống cả hai.');
  if (Number.isNaN(kg)) return fail('Số kí mục tiêu không hợp lệ.');
  if (Number.isNaN(goodReps)) return fail('Số rep chuẩn phải là số nguyên từ 1 đến 100.');
  if (kg === undefined && (goodReps !== undefined || dl)) return fail('Điền số kí mục tiêu, hoặc để trống cả mục Mức tạ.');
  const targetKg = kg === undefined ? undefined : toKg(kg, unit());
  if (targetKg !== undefined && targetKg > 500) return fail('Số kí mục tiêu tối đa 500 kg.');
  const deadline = dl ? new Date(`${dl}T23:59:59`).getTime() : undefined;

  const g: Goals = Object.fromEntries(
    Object.entries({ perWeek, sets, reps, targetKg, targetGoodReps: goodReps, deadline }).filter(([, x]) => x !== undefined),
  );
  const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  btn.disabled = true;
  // set() thay cả nút: mục để trống bị bỏ; setBy = người lưu (luật bảo mật bắt buộc)
  set(ref(db, `goals/${owner}`), Object.keys(g).length ? { ...g, setBy: getUser()!.uid } : null)
    .then(() => ((info.textContent = 'Đã lưu mục tiêu.'), (info.hidden = false)))
    .catch((x) => fail(friendlyError(x)))
    .finally(() => (btn.disabled = false));
});
