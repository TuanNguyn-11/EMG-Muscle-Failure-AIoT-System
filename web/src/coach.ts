// Liên kết HLV – học viên qua mã 6 ký tự (luật bảo mật kiểm tra: chỉ HLV tạo mã, học viên tự gắn mình).
import { get, ref, update } from 'firebase/database';
import { db } from './firebase';
import { getProfile, getUser } from './session';

// bỏ 0/O, 1/I/L cho khỏi đọc nhầm; vẫn khớp luật /^[A-Z0-9]{6}$/
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function randomCode(rand: () => number = Math.random): string {
  return Array.from({ length: 6 }, () => ALPHABET[Math.floor(rand() * ALPHABET.length)]).join('');
}

/** HLV: trả về mã hiện có hoặc tạo mã mới (thử lại khi trùng mã người khác). */
export async function ensureCoachCode(): Promise<string> {
  const existing = getProfile()?.coachCode;
  if (existing) return existing;
  const uid = getUser()!.uid;
  for (let i = 0; i < 5; i++) {
    const code = randomCode();
    try {
      await update(ref(db), { [`coachCodes/${code}`]: uid, [`users/${uid}/profile/coachCode`]: code });
      return code;
    } catch {
      // mã đã có người dùng ⇒ luật từ chối ghi đè; thử mã khác
    }
  }
  throw new Error('Không tạo được mã HLV. Thử lại sau.');
}

/** Học viên: gắn vào HLV theo mã. Trả về tên HLV. */
export async function linkCoach(rawCode: string): Promise<string> {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) throw new Error('Mã HLV gồm 6 chữ cái in hoa hoặc số.');
  const coachUid = (await get(ref(db, `coachCodes/${code}`))).val() as string | null;
  if (!coachUid) throw new Error('Không có HLV nào dùng mã này. Kiểm tra lại với HLV của bạn.');
  const uid = getUser()!.uid;
  if (coachUid === uid) throw new Error('Đây là mã của chính bạn.');
  const old = getProfile()?.coachUid;
  await update(ref(db), {
    [`users/${uid}/profile/coachUid`]: coachUid,
    [`coaches/${coachUid}/students/${uid}`]: true,
    ...(old && old !== coachUid && { [`coaches/${old}/students/${uid}`]: null }),
  });
  return coachName(coachUid);
}

export async function unlinkCoach(): Promise<void> {
  const uid = getUser()!.uid;
  const old = getProfile()?.coachUid;
  if (!old) return;
  await update(ref(db), { [`users/${uid}/profile/coachUid`]: null, [`coaches/${old}/students/${uid}`]: null });
}

/** Tên HLV (học viên chỉ đọc được trường name của HLV mình). */
export async function coachName(coachUid: string): Promise<string> {
  try {
    return ((await get(ref(db, `users/${coachUid}/profile/name`))).val() as string | null) ?? 'HLV';
  } catch {
    return 'HLV';
  }
}
