// Tab Cài đặt: hồ sơ, hiệu chuẩn (MVC + ngưỡng), buổi tập (âm báo, kg/lb), tài khoản & dữ liệu.
import {
  browserPopupRedirectResolver, deleteUser, EmailAuthProvider, GoogleAuthProvider, reauthenticateWithCredential, reauthenticateWithPopup,
  updatePassword, updateProfile, type User,
} from 'firebase/auth';
import { get, onValue, ref, remove, update } from 'firebase/database';
import { DEFAULT_CALIB, friendlyError } from './account';
import { coachName, ensureCoachCode, linkCoach, unlinkCoach } from './coach';
import { toCsv } from './csv';
import { db, DEVICE_ID } from './firebase';
import { parseLive } from './schema';
import { getProfile, getUser } from './session';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const MVC_MS = 5000;

const isPasswordUser = (u: User) => u.providerData.some((p) => p.providerId === 'password');

/** Hiện lỗi/thông báo trong một form (mỗi form có sẵn .form-error và .form-info). */
function status(form: HTMLElement, kind: 'error' | 'info' | 'clear', text = '') {
  const err = form.querySelector<HTMLElement>('.form-error');
  const info = form.querySelector<HTMLElement>('.form-info');
  if (err) { err.textContent = kind === 'error' ? text : ''; err.hidden = kind !== 'error'; }
  if (info) { info.textContent = kind === 'info' ? text : ''; info.hidden = kind !== 'info'; }
}

/** Ô số: rỗng → null; ngoài [lo, hi] → NaN (lỗi). */
function num(id: string, lo: number, hi: number, int = true): number | null {
  const raw = $<HTMLInputElement>(id).value.trim().replace(',', '.');
  if (!raw) return null;
  const v = Number(raw);
  return Number.isFinite(v) && v >= lo && v <= hi && (!int || Number.isInteger(v)) ? v : NaN;
}

async function busy(form: HTMLElement, work: () => Promise<void>) {
  const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    await work();
  } catch (e) {
    status(form, 'error', friendlyError(e));
  } finally {
    if (btn) btn.disabled = false;
  }
}

const profileRef = (sub = '') => ref(db, `users/${getUser()!.uid}/profile${sub}`);

/** Đổ dữ liệu hiện tại vào các form — gọi mỗi lần mở tab. */
export function showSettings() {
  const p = getProfile();
  const u = getUser();
  if (!p || !u) return;
  $<HTMLInputElement>('st-name').value = p.name;
  $<HTMLInputElement>('st-age').value = p.body?.age?.toString() ?? '';
  $<HTMLSelectElement>('st-sex').value = p.body?.sex ?? '';
  $<HTMLInputElement>('st-weight').value = p.body?.weightKg?.toString() ?? '';
  $<HTMLInputElement>('st-height').value = p.body?.heightCm?.toString() ?? '';
  document.querySelectorAll<HTMLInputElement>('input[name="st-arm"]').forEach((r) => (r.checked = r.value === (p.body?.arm ?? 'R')));

  const c = { ...DEFAULT_CALIB, ...p.calib };
  $<HTMLInputElement>('st-good').value = String(c.goodDeg);
  $<HTMLInputElement>('st-min').value = String(c.minDeg);
  $<HTMLInputElement>('st-ratio').value = String(Math.round(c.goodRatioMin * 100));
  renderMvc();

  $<HTMLInputElement>('st-sound').checked = p.prefs?.sound !== false;
  document.querySelectorAll<HTMLInputElement>('input[name="st-unit"]').forEach((r) => (r.checked = r.value === (p.prefs?.unit ?? 'kg')));

  $('st-email').textContent = u.email ?? '—';
  const pw = isPasswordUser(u);
  $('st-provider').textContent = pw ? 'đăng nhập bằng email' : 'đăng nhập bằng Google';
  $('st-pass').hidden = !pw;
  $('st-pass-google').hidden = pw;
  $('st-del-pass-field').hidden = !pw;
  void renderCoach();
  document.querySelectorAll<HTMLElement>('main[data-page="settings"] form').forEach((f) => status(f, 'clear'));
}

function renderMvc() {
  const mvc = getProfile()?.calib?.mvc;
  $('st-mvc-value').textContent = mvc ? `${mvc.toFixed(3)} mV` : 'Theo thiết bị';
  $('st-mvc-source').textContent = mvc ? '(đo trên web)' : '(thiết bị đo ở đầu mỗi phiên)';
  $('st-mvc-reset').hidden = !mvc;
}

// ---- HLV: mã của tôi / Học viên: nhập mã HLV ----
async function renderCoach() {
  const p = getProfile();
  if (!p) return;
  const coach = p.role === 'coach';
  $('st-coach-code').hidden = !coach;
  $('st-coach-link').hidden = coach;
  if (coach) {
    $('st-code-value').textContent = p.coachCode ?? 'Chưa có';
    $('st-code-create').hidden = Boolean(p.coachCode);
    return;
  }
  $('st-coach-unlink').hidden = !p.coachUid;
  $('st-coach-current').textContent = p.coachUid ? `Đang liên kết với HLV ${await coachName(p.coachUid)}.` : 'Chưa liên kết huấn luyện viên.';
}

$('st-code-create').addEventListener('click', async () => {
  const msg = $('st-code-status');
  try {
    const code = await ensureCoachCode();
    $('st-code-value').textContent = code;
    $('st-code-create').hidden = true;
    msg.textContent = 'Đã tạo mã.';
  } catch (e) {
    msg.textContent = e instanceof Error && !(e as { code?: string }).code ? e.message : friendlyError(e);
  }
});

$('st-coach-link').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  status(form, 'clear');
  void busy(form, async () => {
    try {
      const name = await linkCoach($<HTMLInputElement>('st-coach-input').value);
      $<HTMLInputElement>('st-coach-input').value = '';
      status(form, 'info', `Đã liên kết với HLV ${name}.`);
      $('st-coach-current').textContent = `Đang liên kết với HLV ${name}.`;
      $('st-coach-unlink').hidden = false;
    } catch (x) {
      // lỗi kiểm tra của coach.ts (không có mã Firebase) hiện nguyên văn
      status(form, 'error', (x as { code?: string }).code ? friendlyError(x) : (x as Error).message);
    }
  });
});

$('st-coach-unlink').addEventListener('click', async () => {
  if (!window.confirm('Bỏ liên kết? HLV sẽ không xem được lịch sử của bạn nữa.')) return;
  const form = $('st-coach-link');
  try {
    await unlinkCoach();
    status(form, 'info', 'Đã bỏ liên kết.');
    $('st-coach-current').textContent = 'Chưa liên kết huấn luyện viên.';
    $('st-coach-unlink').hidden = true;
  } catch (x) {
    status(form, 'error', friendlyError(x));
  }
});

// ---- Hồ sơ ----
$('st-profile').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  status(form, 'clear');
  const name = $<HTMLInputElement>('st-name').value.trim();
  const age = num('st-age', 10, 100), weightKg = num('st-weight', 20, 300, false), heightCm = num('st-height', 100, 250);
  if (!name) return status(form, 'error', 'Hãy nhập họ và tên.');
  if (Number.isNaN(age)) return status(form, 'error', 'Tuổi phải là số nguyên từ 10 đến 100.');
  if (Number.isNaN(weightKg)) return status(form, 'error', 'Cân nặng phải từ 20 đến 300 kg.');
  if (Number.isNaN(heightCm)) return status(form, 'error', 'Chiều cao phải là số nguyên từ 100 đến 250 cm.');
  const sex = $<HTMLSelectElement>('st-sex').value;
  const arm = document.querySelector<HTMLInputElement>('input[name="st-arm"]:checked')?.value;
  const body = Object.fromEntries(Object.entries({ age, sex: sex || null, weightKg, heightCm, arm }).filter(([, v]) => v !== null && v !== undefined));
  void busy(form, async () => {
    await update(profileRef(), { name, body: Object.keys(body).length ? body : null });
    await updateProfile(getUser()!, { displayName: name });
    status(form, 'info', 'Đã lưu hồ sơ.');
  });
});

// ---- Hiệu chuẩn ----
$('st-calib').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  status(form, 'clear');
  const goodDeg = num('st-good', 60, 170), minDeg = num('st-min', 35, 160), ratio = num('st-ratio', 50, 100);
  if (goodDeg === null || Number.isNaN(goodDeg)) return status(form, 'error', 'Góc rep chuẩn phải là số nguyên từ 60 đến 170°.');
  // vùng nghỉ của bộ đếm = góc tối thiểu − 10°, nên tối thiểu ≥ 35° để tay duỗi (≈ 0–25°) vẫn kết thúc được lần tập
  if (minDeg === null || Number.isNaN(minDeg) || minDeg > goodDeg - 10) return status(form, 'error', `Góc tối thiểu phải từ 35° đến ${goodDeg - 10}° (nhỏ hơn góc chuẩn ít nhất 10°).`);
  if (ratio === null || Number.isNaN(ratio)) return status(form, 'error', 'Ngưỡng hiệu quả phải là số nguyên từ 50 đến 100%.');
  void busy(form, async () => {
    await update(profileRef('/calib'), { goodDeg, minDeg, goodRatioMin: ratio / 100 });
    status(form, 'info', 'Đã lưu. Ngưỡng góc áp dụng từ set tiếp theo; đánh giá Lịch sử tính lại theo ngưỡng mới.');
  });
});

$('st-mvc-measure').addEventListener('click', () => {
  const btn = $<HTMLButtonElement>('st-mvc-measure');
  const msg = $('st-mvc-status');
  btn.disabled = true;
  const t0 = Date.now();
  let max = 0;
  msg.textContent = 'Gồng bắp tay hết sức và giữ trong 5 giây…';
  // chỉ lấy mẫu mới (t gần thời điểm bắt đầu đo), bỏ bản live cũ còn nằm trong database
  const stop = onValue(ref(db, `devices/${DEVICE_ID}/live`), (s) => {
    const l = parseLive(s.val());
    if (l && l.t >= t0 - 1000) max = Math.max(max, l.rms);
  });
  const tick = setInterval(() => (msg.textContent = `Gồng hết sức… ${Math.ceil((MVC_MS - (Date.now() - t0)) / 1000)} giây`), 500);
  setTimeout(async () => {
    stop();
    clearInterval(tick);
    btn.disabled = false;
    if (max <= 0) {
      msg.textContent = 'Không nhận được dữ liệu từ thiết bị. Bật và đeo thiết bị (tab Giám sát hiện LIVE) rồi đo lại.';
      return;
    }
    try {
      await update(profileRef('/calib'), { mvc: Math.round(max * 1000) / 1000 });
      msg.textContent = `Đã lưu MVC = ${max.toFixed(3)} mV.`;
      renderMvc();
    } catch (e) {
      msg.textContent = friendlyError(e);
    }
  }, MVC_MS);
});

$('st-mvc-reset').addEventListener('click', async () => {
  try {
    await remove(profileRef('/calib/mvc'));
    $('st-mvc-status').textContent = 'Đã chuyển về MVC do thiết bị đo.';
    renderMvc();
  } catch (e) {
    $('st-mvc-status').textContent = friendlyError(e);
  }
});

// ---- Buổi tập ----
$('st-prefs').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  status(form, 'clear');
  const unit = document.querySelector<HTMLInputElement>('input[name="st-unit"]:checked')?.value ?? 'kg';
  void busy(form, async () => {
    await update(profileRef('/prefs'), { sound: $<HTMLInputElement>('st-sound').checked, unit });
    status(form, 'info', 'Đã lưu.');
  });
});

// ---- Đổi mật khẩu ----
$('st-pass').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  status(form, 'clear');
  const old = $<HTMLInputElement>('st-pass-old').value, next = $<HTMLInputElement>('st-pass-new').value;
  if (!old) return status(form, 'error', 'Hãy nhập mật khẩu hiện tại.');
  if (next.length < 6) return status(form, 'error', 'Mật khẩu mới cần ít nhất 6 ký tự.');
  if (next !== $<HTMLInputElement>('st-pass-new2').value) return status(form, 'error', 'Hai mật khẩu mới không khớp.');
  void busy(form, async () => {
    const u = getUser()!;
    try {
      await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email!, old));
    } catch (x) {
      const code = (x as { code?: string }).code;
      if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') return status(form, 'error', 'Mật khẩu hiện tại không đúng.');
      throw x;
    }
    await updatePassword(u, next);
    form.reset();
    status(form, 'info', 'Đã đổi mật khẩu.');
  });
});

// ---- Xuất CSV ----
$('st-export').addEventListener('click', async () => {
  const msg = $('st-export-status');
  try {
    const snap = await get(ref(db, `workouts/${getUser()!.uid}`));
    const data = snap.val() ?? {};
    if (!Object.keys(data).length) {
      msg.textContent = 'Chưa có buổi tập nào để xuất.';
      return;
    }
    const url = URL.createObjectURL(new Blob([toCsv(data)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `lich-su-tap-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    msg.textContent = `Đã tạo file với ${Object.keys(data).length} buổi tập.`;
  } catch (e) {
    msg.textContent = friendlyError(e);
  }
});

// ---- Xoá tài khoản ----
$('st-delete').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  status(form, 'clear');
  if ($<HTMLInputElement>('st-del-confirm').value.trim().toUpperCase() !== 'XOA') return status(form, 'error', 'Gõ XOA vào ô xác nhận.');
  const u = getUser()!;
  const pw = $<HTMLInputElement>('st-del-pass').value;
  if (isPasswordUser(u) && !pw) return status(form, 'error', 'Hãy nhập mật khẩu để xác nhận.');
  void busy(form, async () => {
    // Firebase chỉ cho xoá tài khoản vừa đăng nhập lại
    if (isPasswordUser(u)) await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email!, pw));
    else await reauthenticateWithPopup(u, new GoogleAuthProvider(), browserPopupRedirectResolver);
    // ponytail: SPEC v2 câu hỏi mở 2 — đang xoá hẳn lịch sử (riêng tư mặc định), chưa có lựa chọn giữ ẩn danh cho HLV
    const workouts = (await get(ref(db, `workouts/${u.uid}`))).val() ?? {};
    const coachUid = getProfile()?.coachUid;
    const paths: Record<string, null> = { [`goals/${u.uid}`]: null, [`users/${u.uid}`]: null };
    for (const wid of Object.keys(workouts)) paths[`workouts/${u.uid}/${wid}`] = null;
    if (coachUid) paths[`coaches/${coachUid}/students/${u.uid}`] = null;
    await update(ref(db), paths);
    await deleteUser(u);
    location.replace('#/about');
    location.reload(); // xoá sạch trạng thái của tài khoản vừa xoá
  });
});
