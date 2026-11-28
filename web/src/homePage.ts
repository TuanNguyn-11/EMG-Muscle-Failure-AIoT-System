// Trang chủ: trạng thái thiết bị + bắt đầu nhanh, số liệu tuần này, buổi gần nhất (kèm lời khuyên), khối lượng 8 tuần.
import { onValue, ref, type Unsubscribe } from 'firebase/database';
import { DEFAULT_CALIB } from './account';
import { advise } from './advice';
import { db, DEVICE_ID } from './firebase';
import type { Goals } from './goals';
import { parseLive } from './schema';
import { getProfile, getUser } from './session';
import { streak, thisWeek, weeklyVolume, type StatWorkout } from './stats';
import { fromKg, summarize, type SetResult } from './workout';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const dayFmt = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit' });
// dd/mm tự ghép: Intl vi-VN với chỉ ngày + tháng cho ra "09-11"
const shortFmt = { format: (t: number) => { const d = new Date(t); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; } };
const LIVE_FRESH_MS = 5000;

type W = StatWorkout & { id: string; sets: SetResult[] };
let loadedFor: string | null = null;
let stops: Unsubscribe[] = [];
let workouts: W[] | null = null;
let goals: Goals = {};
let liveT = 0;

export function showHome() {
  const me = getUser()?.uid;
  const p = getProfile();
  if (!me || !p) return;
  $('home-title').textContent = `Xin chào, ${p.name}`;
  $('home-students').hidden = p.role !== 'coach';
  if (loadedFor !== me) {
    stops.forEach((s) => s());
    loadedFor = me;
    workouts = null;
    const lost = () => (loadedFor = null);
    stops = [
      onValue(ref(db, `workouts/${me}`), (s) => {
        const min = getProfile()?.calib?.goodRatioMin ?? DEFAULT_CALIB.goodRatioMin;
        workouts = Object.entries((s.val() ?? {}) as Record<string, Omit<W, 'id' | 'sets' | 'summary'> & { summary?: StatWorkout['summary']; sets?: Record<string, SetResult> }>)
          .map(([id, w]) => {
            const sets = Object.values(w.sets ?? {}).sort((a, b) => a.startedAt - b.startedAt);
            return { ...w, id, sets, summary: w.summary ?? summarize(sets, min) };
          })
          .sort((a, b) => b.startedAt - a.startedAt);
        render();
      }, lost),
      onValue(ref(db, `goals/${me}`), (s) => {
        goals = s.val() ?? {};
        render();
      }, lost),
      onValue(ref(db, `devices/${DEVICE_ID}/live`), (s) => {
        liveT = parseLive(s.val())?.t ?? 0;
        renderDevice();
      }, lost),
    ];
  }
  render();
}

// trạng thái thiết bị cần cập nhật theo thời gian (bản live cũ dần đi)
setInterval(() => !$('home-device').closest('main')!.hidden && renderDevice(), 2000);

function renderDevice() {
  const fresh = liveT > 0 && Date.now() - liveT < LIVE_FRESH_MS;
  $('home-device').dataset.state = fresh ? 'live' : 'off';
  $('home-device-text').textContent = fresh
    ? 'Thiết bị đang gửi dữ liệu — sẵn sàng tập.'
    : 'Chưa nhận dữ liệu từ thiết bị. Bật ESP32 và đeo cảm biến, hoặc dùng Fake trong tab Giám sát.';
}

function render() {
  renderDevice();
  if (!workouts) return;
  const now = Date.now();
  const u = getProfile()?.prefs?.unit ?? 'kg';
  const wk = thisWeek(workouts, now);
  const st = streak(workouts, now);
  const tile = (label: string, value: string, sub = '') =>
    `<div class="card stat"><span class="stat-label">${label}</span><span class="stat-value hd-value">${value}</span>${sub ? `<span class="stat-sub">${sub}</span>` : ''}</div>`;
  $('home-stats').innerHTML = [
    tile('Buổi tuần này', goals.perWeek ? `${wk.sessions}<small>/${goals.perWeek}</small>` : String(wk.sessions), goals.perWeek ? 'theo mục tiêu tuần' : '<a href="#/goals">Đặt mục tiêu</a>'),
    tile('Set tuần này', String(wk.sets)),
    tile('Khối lượng tuần này', `${fromKg(wk.volumeKg, u)}<small> ${u}</small>`, 'số kí × rep chuẩn'),
    tile('Chuỗi ngày tập', `${st}<small> ngày</small>`, st ? 'liên tiếp tới nay' : 'tập hôm nay để bắt đầu chuỗi'),
  ].join('');

  // buổi gần nhất (kể cả Giả, có nhãn) + lời khuyên chính
  const last = workouts[0];
  const box = $('home-last');
  if (!last) {
    box.innerHTML = '<p class="hint">Chưa có buổi tập nào. Mở tab Giám sát và bấm <b>Bắt đầu buổi tập</b>.</p>';
  } else {
    const s = last.summary;
    const min = getProfile()?.calib?.goodRatioMin ?? DEFAULT_CALIB.goodRatioMin;
    const prev = workouts.slice(1).find((w) => w.endedAt !== undefined && w.fake === last.fake);
    const tip = advise(s, last.sets, min, prev?.summary.volumeKg)[0];
    const badge = last.endedAt === undefined ? '<span class="badge badge-muted">Chưa kết thúc</span>'
      : s.effective ? '<span class="badge badge-ok">Hiệu quả</span>' : '<span class="badge badge-warn">Chưa hiệu quả</span>';
    box.innerHTML = `<p class="home-last-head"><strong>${dayFmt.format(last.startedAt).replace(/^./, (c) => c.toUpperCase())}</strong>
        <span class="hl-badges">${badge}${last.fake ? '<span class="badge badge-fake">Giả</span>' : ''}</span></p>
      <p class="hl-metrics"><span><b>${s.sets}</b> set</span><span><b>${s.reps}</b> rep</span><span><b>${Math.round(s.goodRatio * 100)}%</b> chuẩn</span><span><b>${fromKg(s.volumeKg, u)}</b> ${u}</span></p>
      ${tip ? `<p class="home-tip">${tip.text}</p>` : ''}
      <a class="back-link" href="#/history/${last.id}">Xem chi tiết →</a>`;
  }

  // biểu đồ cột 8 tuần: một chuỗi, một màu; số ghi trên đầu cột; tuần hiện tại nhấn đậm
  const weeks = weeklyVolume(workouts, now);
  const max = Math.max(...weeks.map((x) => x.volumeKg), 1);
  $('home-bars').innerHTML = weeks
    .map((x, i) => {
      const v = fromKg(x.volumeKg, u);
      const label = shortFmt.format(x.start);
      return `<li class="bar${i === weeks.length - 1 ? ' bar-now' : ''}" title="Tuần ${label}: ${v} ${u}, ${x.sessions} buổi">
        <span class="bar-value">${v || ''}</span>
        <span class="bar-col"><span style="height:${(x.volumeKg / max) * 100}%"></span></span>
        <span class="bar-label">${i === weeks.length - 1 ? 'Tuần này' : label}</span>
        <span class="sr-only">Tuần ${label}: ${v} ${u}, ${x.sessions} buổi</span>
      </li>`;
    })
    .join('');
}
