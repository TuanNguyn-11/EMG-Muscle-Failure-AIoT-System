// Tab Học viên (chỉ HLV): mã HLV, danh sách học viên đã nhập mã, buổi gần nhất, mở Lịch sử / Mục tiêu.
import { get, onValue, ref, type Unsubscribe } from 'firebase/database';
import { friendlyError } from './account';
import { ensureCoachCode } from './coach';
import { db } from './firebase';
import { weekStart } from './goals';
import { getProfile, getUser, type Profile } from './session';
import { summarize, type SetResult, type Summary } from './workout';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const dateFmt = new Intl.DateTimeFormat('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit' });
// tên học viên do người dùng nhập ⇒ escape trước khi đưa vào innerHTML
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

type W = { startedAt: number; endedAt?: number; fake: boolean; summary?: Summary; sets?: Record<string, SetResult> };
let stop: Unsubscribe | undefined;
let loadedFor: string | null = null;
const names = new Map<string, string>(); // uid → tên, cho thanh "Đang xem dữ liệu của …"

export function showStudents() {
  const me = getUser()?.uid;
  if (!me) return;
  renderCode();
  if (loadedFor === me) return;
  stop?.();
  loadedFor = me;
  stop = onValue(
    ref(db, `coaches/${me}/students`),
    (s) => void renderList(Object.keys(s.val() ?? {})),
    (e) => {
      loadedFor = null; // listener đã bị cắt: lần mở tab sau đăng ký lại
      $('sp-status').textContent = friendlyError(e);
    },
  );
}

function renderCode() {
  const code = getProfile()?.coachCode;
  $('sp-code').textContent = code ?? 'Chưa có';
  $('sp-create').hidden = Boolean(code);
}

$('sp-create').addEventListener('click', async () => {
  try {
    $('sp-code').textContent = await ensureCoachCode();
    $('sp-create').hidden = true;
  } catch (e) {
    $('sp-status').textContent = (e as { code?: string }).code ? friendlyError(e) : (e as Error).message;
  }
});

async function renderList(uids: string[]) {
  const status = $('sp-status');
  const list = $('sp-list');
  if (!uids.length) {
    status.textContent = 'Chưa có học viên nào. Gửi mã HLV ở trên cho học viên để họ liên kết.';
    list.replaceChildren();
    return;
  }
  status.textContent = `${uids.length} học viên`;
  const from = weekStart(Date.now());
  const rows = await Promise.all(
    uids.map(async (uid) => {
      // học viên vừa bỏ liên kết thì luật chặn đọc ⇒ bỏ qua dòng đó thay vì làm hỏng cả trang
      const [p, ws] = await Promise.all([
        get(ref(db, `users/${uid}/profile`)).then((s) => s.val() as Profile | null).catch(() => null),
        get(ref(db, `workouts/${uid}`)).then((s) => Object.values((s.val() ?? {}) as Record<string, W>)).catch(() => [] as W[]),
      ]);
      if (!p) return '';
      names.set(uid, p.name);
      const real = ws.filter((w) => !w.fake && w.endedAt !== undefined).sort((a, b) => b.startedAt - a.startedAt);
      const last = real[0];
      // thiếu tổng kết (buổi dở/nhập tay) ⇒ tự tính từ các set, theo ngưỡng của chính học viên
      const ls = last && (last.summary ?? summarize(Object.values(last.sets ?? {}), p.calib?.goodRatioMin ?? 0.8));
      const week = real.filter((w) => w.startedAt >= from).length;
      const body = [p.body?.age && `${p.body.age} tuổi`, p.body?.weightKg && `${p.body.weightKg} kg`].filter(Boolean).join(' · ');
      const lastText = last
        ? `Buổi gần nhất ${dateFmt.format(last.startedAt)}: ${ls!.sets} set, ${Math.round(ls!.goodRatio * 100)}% chuẩn`
        : 'Chưa có buổi tập thật';
      const badge = last ? (ls!.effective ? '<span class="badge badge-ok">Hiệu quả</span>' : '<span class="badge badge-warn">Chưa hiệu quả</span>') : '';
      return `<li class="card sp-item">
        <span class="hl-date"><strong>${esc(p.name)}</strong><span>${body || 'Chưa có hồ sơ cơ thể'}</span></span>
        <span class="sp-info"><span>${lastText}</span><span><b>${week}</b> buổi tuần này</span></span>
        <span class="hl-badges">${badge}</span>
        <span class="sp-actions"><a class="btn btn-sm" href="#/history?u=${uid}">Lịch sử</a><a class="btn btn-sm" href="#/goals?u=${uid}">Mục tiêu</a></span>
      </li>`;
    }),
  );
  list.innerHTML = rows.join('');
}

/** Tên học viên cho thanh ngữ cảnh (đọc từ bộ nhớ hoặc database). */
export async function studentName(uid: string): Promise<string> {
  const cached = names.get(uid);
  if (cached) return cached;
  try {
    const n = ((await get(ref(db, `users/${uid}/profile/name`))).val() as string | null) ?? 'học viên';
    names.set(uid, n);
    return n;
  } catch {
    return 'học viên';
  }
}
