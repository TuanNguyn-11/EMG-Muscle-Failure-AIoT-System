// Đăng ký / đăng nhập / Google / quên mật khẩu / tạo hồ sơ. Mật khẩu chỉ đi qua Firebase Auth.
import {
  createUserWithEmailAndPassword, GoogleAuthProvider, browserPopupRedirectResolver, sendPasswordResetEmail,
  signInWithEmailAndPassword, signInWithPopup, signOut, updateProfile,
} from 'firebase/auth';
import { ref, serverTimestamp, set } from 'firebase/database';
import { auth, db } from './firebase';
import type { Role } from './router';

export const DEFAULT_PREFS = { unit: 'kg', sound: true } as const;
export const DEFAULT_CALIB = { goodDeg: 120, minDeg: 45, goodRatioMin: 0.8 } as const;

export function createProfile(uid: string, name: string, role: Role) {
  return set(ref(db, `users/${uid}/profile`), {
    name: name.trim(), role, createdAt: serverTimestamp(), prefs: DEFAULT_PREFS, calib: DEFAULT_CALIB,
  });
}

export async function register(name: string, email: string, password: string, role: Role) {
  const { user } = await createUserWithEmailAndPassword(auth, email.trim(), password);
  await updateProfile(user, { displayName: name.trim() });
  // nếu bước này lỗi, người dùng sẽ được đưa tới trang hoàn tất hồ sơ — không mất tài khoản
  await createProfile(user.uid, name, role);
}

export const login = (email: string, password: string) => signInWithEmailAndPassword(auth, email.trim(), password);
export const loginWithGoogle = () => signInWithPopup(auth, new GoogleAuthProvider(), browserPopupRedirectResolver);
// url = "Continue" trên trang đặt lại mật khẩu của Firebase ⇒ quay về Đăng nhập (dùng khi chưa đặt được Action URL riêng)
export const resetPassword = (email: string) =>
  sendPasswordResetEmail(auth, email.trim(), { url: `${location.origin}/#/login`, handleCodeInApp: false });
/** Đăng xuất rồi tải lại trang: mọi listener/biến của phiên cũ bị xoá sạch (luật đã chặn đọc sau khi đăng xuất). */
export async function logout() {
  await signOut(auth);
  location.replace('#/about');
  location.reload();
}

const MESSAGES: Record<string, string> = {
  'auth/invalid-email': 'Email không hợp lệ.',
  'auth/missing-email': 'Hãy nhập email.',
  'auth/missing-password': 'Hãy nhập mật khẩu.',
  'auth/invalid-credential': 'Email hoặc mật khẩu không đúng.',
  'auth/wrong-password': 'Email hoặc mật khẩu không đúng.',
  'auth/user-not-found': 'Không có tài khoản với email này.',
  'auth/email-already-in-use': 'Email này đã được đăng ký. Hãy đăng nhập.',
  'auth/weak-password': 'Mật khẩu cần ít nhất 6 ký tự.',
  'auth/too-many-requests': 'Thử quá nhiều lần. Hãy đợi một lát rồi thử lại.',
  'auth/network-request-failed': 'Không kết nối được máy chủ. Kiểm tra mạng.',
  'auth/popup-closed-by-user': 'Bạn đã đóng cửa sổ đăng nhập Google.',
  'auth/popup-blocked': 'Trình duyệt chặn cửa sổ Google. Hãy cho phép popup rồi thử lại.',
  'auth/account-exists-with-different-credential': 'Email này đã đăng ký bằng mật khẩu. Hãy đăng nhập bằng email.',
  'auth/expired-action-code': 'Liên kết đã hết hạn. Về trang Đăng nhập và bấm "Quên mật khẩu?" để nhận liên kết mới.',
  'auth/invalid-action-code': 'Liên kết không hợp lệ hoặc đã được dùng. Về trang Đăng nhập để nhận liên kết mới.',
  'auth/user-disabled': 'Tài khoản này đã bị khoá.',
  PERMISSION_DENIED: 'Không có quyền truy cập dữ liệu này.',
};

/** Lỗi Firebase → câu tiếng Việt cho người dùng. */
export function friendlyError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  return MESSAGES[code] ?? `Có lỗi xảy ra (${code || 'không rõ'}). Thử lại sau.`;
}
