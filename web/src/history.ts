// Tab Lịch sử: danh sách buổi tập và chi tiết một buổi (đánh giá, lời khuyên, các set, nhận xét HLV).
import { onValue, ref, remove, serverTimestamp, set, type Unsubscribe } from 'firebase/database';
import { advise } from './advice';
import { DEFAULT_CALIB, friendlyError } from './account';
import { db } from './firebase';
import { getProfile, getUser } from './session';
import { clock, fromKg, summarize, type SetResult, type Summary } from './workout';

interface Workout {
  startedAt: number;
  endedAt?: number;
  fake: boolean;
  deviceId: string;
  summary?: Summary & { adviceId?: string };
  coachNote?: { text: string; at: number };
  sets?: Record<string, SetResult>;
}
type Row = { id: string; w: Workout; sets: SetResult[]; s: Summary; done: boolean };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const dateFmt = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' });
const day = (t: number) => dateFmt.format(t).replace(/^./, (c) => c.toUpperCase());
const pct = (x: number) => `${Math.round(x * 100)}%`;
const minutes = (ms: number) => `${Math.max(1, Math.round(ms / 60000))} phút`;

let uid: string | null = null;
let stop: Unsubscribe | undefined;
let rows: Row[] | null = null; // null = đang tải
let param: string | undefined;
let lastView: string | null = null;

/** hậu tố ?u= khi đang xem lịch sử người khác (HLV) */
const q = () => (uid && uid !== getUser()?.uid ? `?u=${uid}` : '');
const goodRatioMin = () => getProfile()?.calib?.goodRatioMin ?? DEFAULT_CALIB.goodRatioMin;
const unit = () => getProfile()?.prefs?.unit ?? 'kg';

function toRows(data: Record<string, Workout> | null): Row[] {
  return Object.entries(data ?? {})
    .map(([id, w]) => {
      const sets = Object.values(w.sets ?? {}).sort((a, b) => a.startedAt - b.startedAt);
      // buổi dở (tải lại trang giữa chừng) chưa có summary: tự tính từ các set đã lưu
      return { id, w, sets, s: w.summary ?? summarize(sets, goodRatioMin()), done: w.endedAt !== undefined };
    })
    .sort((a, b) => b.w.startedAt - a.w.startedAt);
}

/** Gọi mỗi khi route #/history hoặc #/history/{id} được hiển thị. `owner` = uid người có lịch sử (HLV xem học viên ở T18). */
export function showHistory(p?: string, viewing?: string) {
  const owner = viewing ?? getUser()?.uid;
  if (!owner) return;
  param = p;
  if (owner !== uid) {
    stop?.();
    uid = owner;
    rows = null;
    stop = onValue(
      ref(db, `workouts/${owner}`),
      (snap) => {
        rows = toRows(snap.val());
        render();
      },
      () => {
        uid = null; // listener đã bị cắt (vd. học viên bỏ liên kết): lần mở sau đăng ký lại
        rows = [];
        $('hl-status').textContent = 'Không tải được lịch sử. Kiểm tra kết nối hoặc đăng nhập lại.';
      },
    );
  }
  render();
}

function render() {
  const detail = param !== undefined;
  document.querySelector<HTMLAnchorElement>('#hd-view .back-link')!.href = `#/history${q()}`;
  $('hl-view').hidden = detail;
  $('hd-view').hidden = !detail;
  if (detail) renderDetail(param!);
  else renderList();
  // đổi giữa danh sách ↔ chi tiết trong cùng tab: đưa focus tới tiêu đề mới
  const view = detail ? `d:${param}` : 'list';
  if (view !== lastView) {
    if (lastView !== null) (detail ? $('hd-title') : $('hl-view').querySelector<HTMLElement>('.page-title'))?.focus({ preventScroll: true });
    lastView = view;
  }
}

function renderList() {
  const list = $('hl-list');
  const status = $('hl-status');
  if (rows === null) return;
  if (!rows.length) {
    status.textContent = 'Chưa có buổi tập nào. Vào tab Giám sát và bấm Bắt đầu buổi tập.';
    list.replaceChildren();
    return;
  }
  const real = rows.filter((r) => !r.w.fake && r.done);
  const effective = real.filter((r) => r.s.effective).length;
  status.textContent = `${rows.length} buổi tập${real.length ? ` · ${effective}/${real.length} buổi thật đạt hiệu quả` : ''}`;
  const u = unit();
  list.innerHTML = rows
    .map(({ id, w, s, done }) => {
      const end = w.endedAt ? `–${timeFmt.format(w.endedAt)} · ${minutes(w.endedAt - w.startedAt)}` : '';
      const badge = !done
        ? '<span class="badge badge-muted">Chưa kết thúc</span>'
        : s.effective
          ? '<span class="badge badge-ok">Hiệu quả</span>'
          : '<span class="badge badge-warn">Chưa hiệu quả</span>';
      return `<li><a class="card hl-item" href="#/history/${id}${q()}">
        <span class="hl-date"><strong>${day(w.startedAt)}</strong><span>${timeFmt.format(w.startedAt)}${end}</span></span>
        <span class="hl-metrics">
          <span><b>${s.sets}</b> set</span><span><b>${s.reps}</b> rep</span>
          <span><b>${pct(s.goodRatio)}</b> chuẩn</span><span><b>${fromKg(s.volumeKg, u)}</b> ${u} khối lượng</span>
        </span>
        <span class="hl-badges">${badge}${w.fake ? '<span class="badge badge-fake">Giả</span>' : ''}</span>
      </a></li>`;
    })
    .join('');
}

function renderDetail(id: string) {
  if (rows === null) {
    $('hd-title').textContent = 'Đang tải…';
    return;
  }
  const i = rows.findIndex((r) => r.id === id);
  const row = rows[i];
  if (!row) {
    $('hd-title').textContent = 'Không tìm thấy buổi tập';
    $('hd-meta').textContent = 'Buổi này có thể đã bị xoá.';
    ['hd-kpis', 'hd-criteria', 'hd-advice', 'hd-sets'].forEach((x) => $(x).replaceChildren());
    $('hd-verdict').textContent = '';
    $('hd-note').hidden = true;
    $('hd-delete').hidden = true;
    return;
  }
  const { w, s, sets, done } = row;
  const u = unit();
  const min = goodRatioMin();
  $('hd-title').textContent = day(w.startedAt);
  $('hd-meta').textContent = [
    `${timeFmt.format(w.startedAt)}${w.endedAt ? `–${timeFmt.format(w.endedAt)} (${minutes(w.endedAt - w.startedAt)})` : ' · chưa kết thúc'}`,
    w.fake ? 'Dữ liệu giả (Fake)' : `Thiết bị ${w.deviceId}`,
  ].join(' · ');

  $('hd-kpis').innerHTML = [
    ['Set', String(s.sets)],
    ['Rep', `${s.reps}`],
    ['Rep chuẩn', `${s.good} (${pct(s.goodRatio)})`],
    ['Khối lượng', `${fromKg(s.volumeKg, u)} ${u}`],
  ].map(([k, v]) => `<div class="card stat"><span class="stat-label">${k}</span><span class="stat-value hd-value">${v}</span></div>`).join('');

  const verdict = $('hd-verdict');
  verdict.dataset.ok = String(done && s.effective);
  verdict.textContent = !done ? 'Chưa kết thúc — đánh giá tạm theo các set đã lưu' : s.effective ? 'Hiệu quả' : 'Chưa hiệu quả';
  const failSet = sets.findIndex((x) => x.failure);
  const crit: [boolean, string][] = [
    [s.goodRatio >= min, `Tỷ lệ rep chuẩn ${pct(s.goodRatio)} (cần ≥ ${pct(min)})`],
    [s.reachedFailure, s.reachedFailure ? `Đã chạm thất bại cơ (set ${failSet + 1})` : 'Chưa chạm thất bại cơ'],
  ];
  $('hd-criteria').innerHTML = crit
    .map(([ok, text]) => `<li data-ok="${ok}"><span class="crit-mark" aria-hidden="true">${ok ? '✓' : '✗'}</span><span class="sr-only">${ok ? 'Đạt: ' : 'Chưa đạt: '}</span>${text}</li>`)
    .join('');

  // khối lượng buổi trước (cũ hơn, cùng loại thật/giả) để so tiến bộ
  const prev = rows.slice(i + 1).find((r) => r.done && r.w.fake === w.fake);
  $('hd-advice').innerHTML = advise(s, sets, min, prev?.s.volumeKg).map((a) => `<li>${a.text}</li>`).join('');

  // HLV (đang xem học viên) viết/sửa nhận xét; học viên chỉ đọc
  const coachView = uid !== getUser()?.uid;
  $('hd-note').hidden = !coachView && !w.coachNote;
  $('hd-note-text').textContent = w.coachNote?.text ?? (coachView ? 'Chưa có nhận xét.' : ''); // chữ người dùng nhập: textContent
  const noteForm = $<HTMLFormElement>('hd-note-form');
  noteForm.hidden = !coachView;
  if (coachView && noteForm.dataset.wid !== id) {
    noteForm.dataset.wid = id; // chỉ đổ lại khi đổi buổi: không xoá chữ HLV đang gõ
    $<HTMLTextAreaElement>('hd-note-input').value = w.coachNote?.text ?? '';
    noteForm.querySelectorAll<HTMLElement>('.form-error, .form-info').forEach((x) => (x.hidden = true));
  }

  $('hd-sets').innerHTML = sets.length
    ? sets
        .map((x, k) => `<tr><th scope="row">${k + 1}</th><td>${fromKg(x.weightKg, u)} ${u}</td><td>${x.reps}</td><td>${x.good}</td><td>${x.bad}</td>
          <td>${clock(x.endedAt - x.startedAt)}</td><td>${x.failure ? 'Có' : 'Không'}</td></tr>`)
        .join('')
    : '<tr><td colspan="7" class="muted">Chưa có set nào.</td></tr>';

  $('hd-delete').hidden = !(w.fake && uid === getUser()?.uid);
}

$('hd-delete').addEventListener('click', async () => {
  if (!uid || !param || !window.confirm('Xoá buổi tập giả này? Không khôi phục được.')) return;
  try {
    await remove(ref(db, `workouts/${uid}/${param}`));
    location.hash = '#/history';
  } catch {
    window.alert('Không xoá được. Kiểm tra kết nối rồi thử lại.');
  }
});

$('hd-note-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const err = form.querySelector<HTMLElement>('.form-error')!, info = form.querySelector<HTMLElement>('.form-info')!;
  err.hidden = info.hidden = true;
  const text = $<HTMLTextAreaElement>('hd-note-input').value.trim();
  if (!text) {
    err.textContent = 'Hãy viết nhận xét.';
    err.hidden = false;
    return;
  }
  const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  btn.disabled = true;
  set(ref(db, `workouts/${uid}/${param}/coachNote`), { text, at: serverTimestamp() })
    .then(() => ((info.textContent = 'Đã lưu nhận xét. Học viên sẽ thấy trong Lịch sử.'), (info.hidden = false)))
    .catch((x) => ((err.textContent = friendlyError(x)), (err.hidden = false)))
    .finally(() => (btn.disabled = false));
});
