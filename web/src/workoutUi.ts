// Luồng buổi tập trên tab Giám sát: bắt đầu buổi → (số kí → set → nghỉ)* → kết thúc. Ghi Firebase.
import { get, onValue, push, ref, remove, serverTimestamp, set, update } from 'firebase/database';
import { DEFAULT_CALIB } from './account';
import { advise } from './advice';
import { db, DEVICE_ID } from './firebase';
import { getProfile, getUser } from './session';
import { clock, fromKg, parseWeight, summarize, toKg, type SetResult, type Unit } from './workout';

/** Điểm nối với live.ts (dữ liệu, đếm rep, Fake). */
export interface LiveHooks {
  isFake(): boolean;
  /** bắt đầu đếm cho set mới từ thời điểm t (epoch ms, cùng đồng hồ với dữ liệu); Fake thì chạy lại bộ sinh dữ liệu */
  beginSet(t: number): void;
  /** dừng đếm, trả về số rep và thất bại cơ của set */
  endSet(): { reps: number; good: number; bad: number; failure: boolean; failureAt?: number };
  /** thời điểm hiện tại theo đồng hồ server (epoch ms) */
  now(): number;
  setFakeLocked(locked: boolean): void;
}

type ActiveSet = { id: string; no: number; startedAt: number; weightKg: number };
type State =
  | { kind: 'idle'; last?: { wid: string; text: string } }
  | { kind: 'active'; wid: string; fake: boolean; sets: SetResult[]; cur: ActiveSet }
  | { kind: 'resting'; wid: string; fake: boolean; sets: SetResult[]; restFrom: number };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function initWorkoutUi(live: LiveHooks) {
  const bar = document.querySelector<HTMLElement>('.workout-bar')!;
  const title = $('wb-title'), detail = $('wb-detail'), alertBox = $('wb-alert');
  const btnStart = $<HTMLButtonElement>('wb-start'), btnNext = $<HTMLButtonElement>('wb-next');
  const btnEndSet = $<HTMLButtonElement>('wb-endset'), btnEnd = $<HTMLButtonElement>('wb-end');
  const dialog = $<HTMLDialogElement>('weight-dialog'), form = $<HTMLFormElement>('weight-form');
  const input = $<HTMLInputElement>('wd-input'), wdErr = $('wd-error');

  let state: State = { kind: 'idle' };
  let pendingWid: string | null = null; // buổi đã tạo nhưng chưa có set nào (đang mở hộp số kí)
  let failureShown = false;
  let goal: { sets?: number; reps?: number } = {}; // mục tiêu set × rep, đọc lúc bắt đầu buổi
  // ai đang giữ thiết bị (để biết người khác đang tập — HLV theo dõi học viên)
  let holder: { uid: string; at: number; name?: string } | null = null;
  onValue(ref(db, `devices/${DEVICE_ID}/control`), (s) => {
    const c = s.val() as { uid: string; at: number } | null;
    holder = c && c.uid !== getUser()?.uid ? { ...c } : null;
    if (holder) {
      const h = holder;
      // HLV đọc được tên học viên của mình; người khác thì luật chặn ⇒ "người khác"
      get(ref(db, `users/${h.uid}/profile/name`)).then((n) => (h.name = n.val() ?? undefined), () => undefined).finally(render);
    }
    render();
  });
  const busyByOther = () => holder !== null && live.now() - holder.at < 120_000 && !live.isFake();

  const unit = (): Unit => getProfile()?.prefs?.unit ?? 'kg';
  const uid = () => getUser()!.uid;
  const wPath = (wid: string) => `workouts/${uid()}/${wid}`;

  const showAlert = (text: string) => {
    alertBox.textContent = text;
    alertBox.hidden = !text;
  };

  function render() {
    bar.dataset.state = state.kind;
    btnStart.hidden = state.kind !== 'idle';
    btnNext.hidden = state.kind !== 'resting';
    btnEndSet.hidden = state.kind !== 'active';
    btnEnd.hidden = state.kind === 'idle';
    live.setFakeLocked(state.kind !== 'idle');
    const u = unit();
    btnStart.disabled = state.kind === 'idle' && busyByOther();
    if (state.kind === 'idle' && busyByOther()) {
      title.textContent = 'Thiết bị đang được dùng';
      detail.textContent = `${holder!.name ?? 'Người khác'} đang tập — biểu đồ và mô hình 3D bên dưới là dữ liệu trực tiếp của họ.`;
    } else if (state.kind === 'idle') {
      title.textContent = state.last ? 'Đã lưu buổi tập' : 'Chưa bắt đầu buổi tập';
      detail.innerHTML = state.last?.text ?? (live.isFake() ? 'Đang dùng dữ liệu giả (Fake).' : 'Đeo thiết bị rồi bấm Bắt đầu buổi tập.');
    } else if (state.kind === 'active') {
      const c = state.cur;
      title.textContent = `Set ${c.no}${goal.sets ? `/${goal.sets}` : ''} · ${fromKg(c.weightKg, u)} ${u}`;
      detail.textContent = `Đang tập ${clock(live.now() - c.startedAt)}${goal.reps ? ` · mục tiêu ${goal.reps} rep chuẩn` : ''}`;
    } else {
      const last = state.sets[state.sets.length - 1]!;
      title.textContent = `Đang nghỉ ${clock(live.now() - state.restFrom)}`;
      const enough = goal.sets && state.sets.length >= goal.sets ? ` · đã đủ ${goal.sets} set mục tiêu` : '';
      detail.textContent = `Set ${state.sets.length} xong: ${fromKg(last.weightKg, u)} ${u} · ${last.reps} rep (${last.good} chuẩn)${last.failure ? ' · đã tới thất bại cơ' : ''}${enough}`;
    }
  }
  setInterval(() => (state.kind !== 'idle' || holder) && render(), 1000); // đồng hồ set/nghỉ; hết hạn giữ thiết bị

  // ---- Điều khiển thiết bị (bỏ qua khi Fake) ----
  async function command(action: 'start' | 'stop', wid: string, setId: string) {
    await update(ref(db, `devices/${DEVICE_ID}`), {
      control: { uid: uid(), workoutId: wid, ...(action === 'start' && { setId }), at: serverTimestamp() },
      command: { action, setId, at: serverTimestamp() },
    });
  }

  // ---- Hộp thoại số kí ----
  function askWeight() {
    const no = state.kind === 'resting' ? state.sets.length + 1 : 1;
    $('wd-title').textContent = `Set ${no} · Số kí tạ`;
    $('wd-unit').textContent = unit();
    input.value = ''; // SPEC v2: nhập tự do mỗi set, không điền sẵn
    input.removeAttribute('aria-invalid');
    wdErr.hidden = true;
    dialog.showModal();
    input.focus();
  }
  $('wd-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    // huỷ ngay set đầu tiên ⇒ bỏ buổi rỗng vừa tạo
    if (pendingWid && state.kind === 'idle') void remove(ref(db, wPath(pendingWid)));
    pendingWid = null;
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = parseWeight(input.value);
    if (v === null) {
      wdErr.textContent = `Nhập số kí lớn hơn 0 (ví dụ 7,5 ${unit()}).`;
      wdErr.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    void startSet(toKg(v, unit()));
  });

  async function startSet(weightKg: number) {
    const wid = state.kind === 'idle' ? pendingWid! : state.wid;
    const fake = state.kind === 'idle' ? live.isFake() : state.fake;
    const sets = state.kind === 'idle' ? [] : state.sets;
    const setId = push(ref(db, `${wPath(wid)}/sets`)).key!;
    try {
      if (!fake) await command('start', wid, setId);
    } catch {
      wdErr.textContent = 'Thiết bị đang được người khác sử dụng hoặc mất kết nối. Thử lại sau.';
      wdErr.hidden = false;
      return;
    }
    pendingWid = null; // đã có set: đóng hộp thoại không xoá buổi nữa
    dialog.close();
    const startedAt = live.now();
    live.beginSet(startedAt);
    failureShown = false;
    showAlert('');
    state = { kind: 'active', wid, fake, sets, cur: { id: setId, no: sets.length + 1, startedAt, weightKg } };
    render();
  }

  btnStart.addEventListener('click', async () => {
    showAlert('');
    try {
      goal = ((await get(ref(db, `goals/${uid()}`))).val() as typeof goal | null) ?? {};
      const w = push(ref(db, `workouts/${uid()}`));
      await set(w, { startedAt: serverTimestamp(), fake: live.isFake(), deviceId: live.isFake() ? 'fake' : DEVICE_ID });
      pendingWid = w.key;
    } catch {
      return showAlert('Không tạo được buổi tập. Kiểm tra kết nối rồi thử lại.');
    }
    askWeight();
  });
  btnNext.addEventListener('click', askWeight);

  // ---- Thông báo thất bại cơ: nền đỏ, giao diện phía sau xám (::backdrop), còi hú ----
  const failDlg = $<HTMLDialogElement>('failure-dialog');
  let stopSiren: (() => void) | undefined;
  const closeFailure = () => {
    stopSiren?.();
    stopSiren = undefined;
    if (failDlg.open) failDlg.close();
  };
  $('fd-end').addEventListener('click', () => btnEndSet.click());
  $('fd-continue').addEventListener('click', closeFailure);
  failDlg.addEventListener('cancel', closeFailure); // phím Esc = Tập tiếp

  async function finishSet(): Promise<SetResult[]> {
    closeFailure();
    if (state.kind !== 'active') return state.kind === 'resting' ? state.sets : [];
    const { wid, fake, cur } = state;
    const r = live.endSet();
    const result: SetResult = { startedAt: cur.startedAt, endedAt: Math.max(cur.startedAt, live.now()), weightKg: cur.weightKg, ...r };
    if (result.failureAt === undefined) delete result.failureAt;
    const sets = [...state.sets, result];
    state = { kind: 'resting', wid, fake, sets, restFrom: live.now() };
    showAlert('');
    render();
    await set(ref(db, `${wPath(wid)}/sets/${cur.id}`), result);
    if (!fake) await command('stop', wid, cur.id).catch(() => undefined); // mất quyền: thiết bị tự dừng khi hết hạn
    return sets;
  }

  btnEndSet.addEventListener('click', () => void finishSet().catch(() => showAlert('Không lưu được set. Kiểm tra kết nối.')));

  btnEnd.addEventListener('click', async () => {
    if (state.kind === 'idle') return;
    if (!window.confirm('Kết thúc bài tập hôm nay và lưu lại?')) return;
    try {
      const sets = await finishSet();
      if (state.kind !== 'resting') return;
      const { wid, fake } = state;
      const goodRatioMin = getProfile()?.calib?.goodRatioMin ?? DEFAULT_CALIB.goodRatioMin;
      const summary = summarize(sets, goodRatioMin);
      const adviceId = advise(summary, sets, goodRatioMin)[0]?.id; // lời khuyên chính, để Trang chủ/HLV tóm tắt
      await update(ref(db, wPath(wid)), { endedAt: serverTimestamp(), summary: { ...summary, ...(adviceId && { adviceId }) } });
      if (!fake) await remove(ref(db, `devices/${DEVICE_ID}/control`)).catch(() => undefined);
      const pct = Math.round(summary.goodRatio * 100);
      state = {
        kind: 'idle',
        last: {
          wid,
          text: `${summary.sets} set · ${summary.reps} rep · ${pct}% chuẩn · ${summary.effective ? 'Hiệu quả' : 'Chưa hiệu quả'}${fake ? ' · Giả' : ''} — <a href="#/history/${wid}">xem trong Lịch sử</a>`,
        },
      };
      render();
    } catch {
      showAlert('Không lưu được buổi tập. Kiểm tra kết nối rồi bấm lại Kết thúc bài tập.');
    }
  });

  // Rời trang khi còn buổi tập dở ⇒ hỏi lại (dữ liệu set đang tập sẽ mất)
  window.addEventListener('beforeunload', (e) => {
    if (state.kind !== 'idle') e.preventDefault();
  });

  render();

  return {
    /** live.ts gọi khi AI vừa chốt "ĐÃ THẤT BẠI CƠ" */
    onFailure() {
      if (state.kind !== 'active' || failureShown) return;
      failureShown = true;
      showAlert('Đã tới thất bại cơ — nên kết thúc set.');
      const c = state.cur;
      const total = document.getElementById('rep-total')?.textContent ?? '0';
      const good = document.getElementById('rep-good')?.textContent ?? '0';
      $('fd-detail').textContent = `Set ${c.no} · ${fromKg(c.weightKg, unit())} ${unit()} · ${total} rep (${good} chuẩn). Nên dừng set để nghỉ.`;
      failDlg.showModal();
      $('fd-end').focus(); // Enter/Space = Kết thúc set ngay
      if (getProfile()?.prefs?.sound !== false) stopSiren = siren();
    },
    refresh: render,
  };
}

/** Còi hú lên xuống (~3 s), không cần file âm thanh. Trả về hàm dừng sớm. */
function siren(): () => void {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = 'sawtooth';
    const t0 = ctx.currentTime, WAILS = 3, PERIOD = 1; // 3 lần hú, mỗi lần 1 s: 650 → 1300 → 650 Hz
    osc.frequency.setValueAtTime(650, t0);
    for (let i = 0; i < WAILS; i++) {
      osc.frequency.linearRampToValueAtTime(1300, t0 + i * PERIOD + PERIOD / 2);
      osc.frequency.linearRampToValueAtTime(650, t0 + (i + 1) * PERIOD);
    }
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.18, t0 + 0.05);
    gain.gain.setValueAtTime(0.18, t0 + WAILS * PERIOD - 0.1);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + WAILS * PERIOD);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(t0 + WAILS * PERIOD);
    osc.onended = () => void ctx.close();
    return () => {
      try { osc.stop(); } catch { /* đã dừng */ }
    };
  } catch {
    return () => undefined; // trình duyệt chặn âm thanh: vẫn còn thông báo chữ
  }
}
