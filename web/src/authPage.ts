// Trang Đăng nhập / Đăng ký / Quên mật khẩu và trang Hoàn tất hồ sơ (sau Google lần đầu).
import { createProfile, friendlyError, login, loginWithGoogle, logout, register, resetPassword } from './account';
import type { Role } from './router';
import { getUser, onSessionChange } from './session';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function initAuthPages() {
  const form = $<HTMLFormElement>('auth-form');
  const page = form.closest<HTMLElement>('[data-page]')!;
  const err = $('auth-error');
  const info = $('auth-info');
  const submit = $<HTMLButtonElement>('auth-submit');
  const name = $<HTMLInputElement>('f-name');
  const email = $<HTMLInputElement>('f-email');
  const pass = $<HTMLInputElement>('f-pass');
  const pass2 = $<HTMLInputElement>('f-pass2');
  let mode: 'login' | 'register' = 'login';

  const show = (el: HTMLElement, text: string) => {
    el.textContent = text;
    el.hidden = !text;
  };
  const clear = () => {
    show(err, '');
    show(info, '');
    form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
  };
  const fail = (text: string, field?: HTMLInputElement) => {
    show(err, text);
    if (field) {
      field.setAttribute('aria-invalid', 'true');
      field.focus();
    }
  };
  const busy = async (btn: HTMLButtonElement, work: () => Promise<unknown>) => {
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    try {
      await work();
    } catch (e) {
      fail(friendlyError(e));
    } finally {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  };

  const setMode = (m: typeof mode) => {
    mode = m;
    page.dataset.mode = m;
    $('mode-login').setAttribute('aria-pressed', String(m === 'login'));
    $('mode-register').setAttribute('aria-pressed', String(m === 'register'));
    $('auth-title').textContent = m === 'login' ? 'Đăng nhập' : 'Tạo tài khoản';
    submit.textContent = m === 'login' ? 'Đăng nhập' : 'Tạo tài khoản';
    pass.autocomplete = m === 'login' ? 'current-password' : 'new-password';
    clear();
  };
  // đăng xuất ⇒ xoá mật khẩu khỏi form, người dùng máy kế tiếp không đăng nhập lại được
  onSessionChange(() => {
    if (getUser()) return;
    pass.value = '';
    pass2.value = '';
    clear();
  });
  $('mode-login').addEventListener('click', () => setMode('login'));
  $('mode-register').addEventListener('click', () => setMode('register'));
  setMode('login');

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clear();
    if (mode === 'register' && !name.value.trim()) return fail('Hãy nhập họ và tên.', name);
    if (!email.value.trim()) return fail('Hãy nhập email.', email);
    if (!pass.value) return fail('Hãy nhập mật khẩu.', pass);
    if (mode === 'register' && pass.value.length < 6) return fail('Mật khẩu cần ít nhất 6 ký tự.', pass);
    if (mode === 'register' && pass.value !== pass2.value) return fail('Hai mật khẩu không khớp.', pass2);
    const role = (form.querySelector<HTMLInputElement>('input[name="role"]:checked')?.value ?? 'student') as Role;
    void busy(submit, async () => {
      if (mode === 'login') await login(email.value, pass.value);
      else await register(name.value, email.value, pass.value, role);
      // không tự chuyển trang: router thấy đã đăng nhập sẽ đưa tới ?next= hoặc Trang chủ
    });
  });

  $('forgot').addEventListener('click', () => {
    clear();
    if (!email.value.trim()) return fail('Nhập email ở trên rồi bấm lại "Quên mật khẩu?".', email);
    void busy($('forgot') as HTMLButtonElement, async () => {
      await resetPassword(email.value);
      show(info, `Nếu ${email.value.trim()} đã đăng ký, bạn sẽ nhận email có liên kết đặt lại mật khẩu (hiệu lực 1 giờ). Kiểm tra cả mục Spam.`);
    });
  });

  $('google').addEventListener('click', () => {
    clear();
    void busy($('google') as HTMLButtonElement, async () => {
      await loginWithGoogle(); // lần đầu chưa có hồ sơ: router tự chuyển sang Hoàn tất hồ sơ
    });
  });

  // ---- Hoàn tất hồ sơ ----
  const onb = $<HTMLFormElement>('onb-form');
  const onbName = $<HTMLInputElement>('onb-name');
  const onbErr = $('onb-error');
  onSessionChange(() => {
    const u = getUser();
    if (u && !onbName.value) onbName.value = u.displayName ?? '';
  });
  onb.addEventListener('submit', (e) => {
    e.preventDefault();
    onbErr.hidden = true;
    const u = getUser();
    if (!u) return;
    if (!onbName.value.trim()) {
      onbErr.textContent = 'Hãy nhập họ và tên.';
      onbErr.hidden = false;
      onbName.focus();
      return;
    }
    const role = (onb.querySelector<HTMLInputElement>('input[name="onb-role"]:checked')?.value ?? 'student') as Role;
    const btn = onb.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    btn.disabled = true;
    createProfile(u.uid, onbName.value, role)
      .then(() => (location.hash = '#/home'))
      .catch((x) => {
        onbErr.textContent = friendlyError(x);
        onbErr.hidden = false;
      })
      .finally(() => (btn.disabled = false));
  });
  $('onb-logout').addEventListener('click', () => void logout());
}
