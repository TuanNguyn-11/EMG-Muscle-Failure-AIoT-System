// Trang Đặt lại mật khẩu: mở từ link trong email của Firebase (?mode=resetPassword&oobCode=…).
// Firebase Console → Authentication → Templates → Password reset → "Customize action URL" phải trỏ về web này.
import { confirmPasswordReset, verifyPasswordResetCode } from 'firebase/auth';
import { friendlyError } from './account';
import { auth } from './firebase';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let checked: string | null = null; // oobCode đã kiểm tra (tránh gọi lại khi trang render lại)
let code = '';

/** Link email có ?mode=… trong query (không phải hash) ⇒ chuyển sang route #/reset. Gọi một lần khi tải trang. */
export function routeActionLink() {
  const mode = new URLSearchParams(location.search).get('mode');
  if (mode && !location.hash.startsWith('#/reset')) location.replace(`${location.search}#/reset`);
}

/** Bỏ mã khỏi thanh địa chỉ (không để lại trong lịch sử / ảnh chụp màn hình). */
const clearQuery = () => history.replaceState(null, '', `${location.pathname}${location.hash}`);

function invalid(text: string) {
  $('rs-status').textContent = text;
  $('rs-fields').hidden = true;
  $('rs-again').hidden = false;
  clearQuery();
}

export function showReset() {
  const q = new URLSearchParams(location.search);
  const oob = q.get('oobCode');
  if (checked !== null && checked === (oob ?? '')) return;
  checked = oob ?? '';
  $('rs-login').hidden = true;
  $('rs-again').hidden = true;
  if (q.get('mode') !== 'resetPassword' || !oob) {
    // đã đổi xong (query bị xoá) hoặc mở #/reset trực tiếp
    if (!$('rs-login').dataset.done) invalid('Liên kết không hợp lệ. Hãy dùng đúng liên kết trong email đặt lại mật khẩu.');
    else $('rs-login').hidden = false;
    return;
  }
  code = oob;
  $('rs-status').textContent = 'Đang kiểm tra liên kết…';
  verifyPasswordResetCode(auth, code)
    .then((email) => {
      $('rs-status').textContent = `Đặt mật khẩu mới cho ${email}.`;
      $<HTMLInputElement>('rs-email').value = email;
      $('rs-fields').hidden = false;
      $<HTMLInputElement>('rs-pass').focus();
    })
    .catch((e) => invalid(friendlyError(e)));
}

$('rs-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const err = document.querySelector<HTMLElement>('#rs-form .form-error')!;
  const fail = (t: string, id?: string) => {
    err.textContent = t;
    err.hidden = false;
    if (id) $(id).focus();
  };
  err.hidden = true;
  const pass = $<HTMLInputElement>('rs-pass').value;
  if (pass.length < 6) return fail('Mật khẩu cần ít nhất 6 ký tự.', 'rs-pass');
  if (pass !== $<HTMLInputElement>('rs-pass2').value) return fail('Hai mật khẩu không khớp.', 'rs-pass2');
  const btn = document.querySelector<HTMLButtonElement>('#rs-form button[type="submit"]')!;
  btn.disabled = true;
  confirmPasswordReset(auth, code, pass)
    .then(() => {
      $('rs-fields').hidden = true;
      $('rs-status').textContent = 'Đã đổi mật khẩu. Hãy đăng nhập bằng mật khẩu mới.';
      $('rs-login').dataset.done = '1';
      $('rs-login').hidden = false;
      $<HTMLInputElement>('f-email').value = $<HTMLInputElement>('rs-email').value; // điền sẵn email ở trang Đăng nhập
      clearQuery();
      $('rs-login').focus();
    })
    .catch((x) => fail(friendlyError(x)))
    .finally(() => (btn.disabled = false));
});
