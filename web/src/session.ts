// Trạng thái đăng nhập + hồ sơ hiện tại; báo cho các trang khi thay đổi.
import { onAuthStateChanged, type User } from 'firebase/auth';
import { onValue, ref, type Unsubscribe } from 'firebase/database';
import { auth, db } from './firebase';
import type { Role, Session } from './router';

export interface Profile {
  name: string;
  role: Role;
  createdAt: number;
  prefs?: { unit?: 'kg' | 'lb'; sound?: boolean };
  calib?: { mvc?: number; goodDeg?: number; minDeg?: number; goodRatioMin?: number };
  body?: { age?: number; sex?: 'M' | 'F' | 'O'; weightKg?: number; heightCm?: number; arm?: 'R' | 'L' };
  coachUid?: string;
  coachCode?: string;
}

let session: Session = { state: 'loading' };
let user: User | null = null;
let profile: Profile | null = null;
const listeners = new Set<() => void>();
let stopProfile: Unsubscribe | undefined;

const set = (s: Session) => {
  session = s;
  listeners.forEach((f) => f());
};

onAuthStateChanged(auth, (u) => {
  stopProfile?.();
  user = u;
  profile = null;
  if (!u) return set({ state: 'guest' });
  set({ state: 'loading' });
  stopProfile = onValue(
    ref(db, `users/${u.uid}/profile`),
    (snap) => {
      const p = snap.val() as Profile | null;
      profile = p && (p.role === 'student' || p.role === 'coach') ? p : null;
      set(profile ? { state: 'user', role: profile.role } : { state: 'needsProfile' });
    },
    // không đọc được hồ sơ (mất mạng/rules) ⇒ coi như chưa có, để người dùng vẫn thấy trang hoàn tất hồ sơ
    () => set({ state: 'needsProfile' }),
  );
});

export const getSession = () => session;
export const getUser = () => user;
export const getProfile = () => profile;
export function onSessionChange(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}
