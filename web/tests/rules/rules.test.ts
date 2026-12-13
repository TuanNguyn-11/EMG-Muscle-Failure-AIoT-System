// Chạy bằng `npm run test:rules` (firebase emulators:exec khởi động emulator database).
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const DEV = 'esp32s3-01';
const SID = 's1763470000000';
const T = '1763470000100';
const meta = { deviceId: DEV, startedAt: 1763470000000, fsRaw: 1000, rmsRef: 0.6, fwVersion: 't' };
const proc = { t: 1763470000100, rms: 0.3, angle: 90, label: 0 };
const live = { sessionId: SID, ...proc };

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-emg',
    database: { rules: readFileSync('database.rules.json', 'utf8') },
  });
});
afterAll(() => env.cleanup());

beforeEach(async () => {
  await env.clearDatabase();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await ctx.database().ref('config/deviceUids').set({ devUid: DEV, otherUid: 'esp32s3-02' });
  });
});

const device = () => env.authenticatedContext('devUid').database();
const anon = () => env.unauthenticatedContext().database();
const seedSession = () => env.withSecurityRulesDisabled((ctx) => ctx.database().ref(`sessions/${SID}/meta`).set(meta));

describe('đọc', () => {
  it('v2: phải đăng nhập mới đọc live, sessions, sessionData', async () => {
    const user = env.authenticatedContext('u1').database();
    await assertFails(anon().ref(`devices/${DEV}/live`).get());
    await assertFails(anon().ref('sessions').get());
    await assertFails(anon().ref(`sessionData/${SID}`).get());
    await assertSucceeds(user.ref(`devices/${DEV}/live`).get());
    await assertSucceeds(user.ref('sessions').get());
    await assertSucceeds(user.ref(`sessionData/${SID}`).get());
  });
  it('không ai đọc được config', async () => {
    await assertFails(anon().ref('config').get());
    await assertFails(device().ref('config').get());
  });
});

describe('ghi của web (ẩn danh)', () => {
  it('bị chặn ở mọi nhánh', async () => {
    await seedSession();
    await assertFails(anon().ref(`devices/${DEV}/live`).set(live));
    await assertFails(anon().ref(`sessions/${SID}/meta/endedAt`).set(1763470009999));
    await assertFails(anon().ref(`sessionData/${SID}/processed/${T}`).set(proc));
    await assertFails(anon().ref(`sessions/${SID}`).remove());
  });
  it('tài khoản không đăng ký cũng bị chặn', async () => {
    const stranger = env.authenticatedContext('strangerUid').database();
    await assertFails(stranger.ref(`devices/${DEV}/live`).set(live));
    await assertFails(stranger.ref(`sessions/${SID}/meta`).set(meta));
  });
});

describe('ghi của thiết bị', () => {
  it('ghi được đúng luồng như simulator', async () => {
    const db = device();
    await assertSucceeds(db.ref(`sessions/${SID}/meta`).set(meta));
    await assertSucceeds(db.ref().update({
      [`devices/${DEV}/live`]: live,
      [`sessionData/${SID}/processed/${T}`]: proc,
      [`sessionData/${SID}/raw/${T}`]: { t0: proc.t, v: [1, -2, 3] },
    }));
    await assertSucceeds(db.ref(`sessions/${SID}`).update({
      'meta/endedAt': 1763470009999,
      summary: { failureAtMs: 5000, rmsMax: 0.7, durationMs: 9999 },
    }));
  });

  it('không ghi được live của thiết bị khác', async () => {
    await assertFails(device().ref('devices/esp32s3-02/live').set(live));
  });

  it('không chiếm hoặc xoá phiên của thiết bị khác', async () => {
    await seedSession();
    const other = env.authenticatedContext('otherUid').database();
    await assertFails(other.ref(`sessions/${SID}/meta`).set({ ...meta, deviceId: 'esp32s3-02' }));
    await assertFails(other.ref(`sessionData/${SID}/processed/${T}`).set(proc));
    await assertFails(device().ref(`sessions/${SID}`).remove());
  });

  it('không ghi dữ liệu trước khi có meta', async () => {
    await assertFails(device().ref(`sessionData/${SID}/processed/${T}`).set(proc));
  });

  it('bản ghi sai kiểu bị từ chối', async () => {
    await seedSession();
    const db = device();
    await assertFails(db.ref(`devices/${DEV}/live`).set({ ...live, label: 2 }));
    await assertFails(db.ref(`devices/${DEV}/live`).set({ ...live, angle: 500 }));
    await assertFails(db.ref(`sessionData/${SID}/processed/${T}`).set({ ...proc, rms: -1 }));
    await assertFails(db.ref(`sessionData/${SID}/processed/${T}`).set({ ...proc, extra: 1 }));
    await assertFails(db.ref(`sessionData/${SID}/processed/abc`).set(proc));
    await assertFails(db.ref(`sessionData/${SID}/raw/${T}`).set({ t0: proc.t, v: [99999] }));
    await assertFails(db.ref(`sessions/${SID}/meta/endedAt`).set(1));
    await assertFails(db.ref(`sessions/bad-id/meta`).set(meta));
  });
});

describe('users (v2)', () => {
  const profile = { name: 'An', role: 'student', createdAt: 1, prefs: { unit: 'kg', sound: true }, calib: { goodDeg: 120, minDeg: 45, goodRatioMin: 0.8 } };
  const me = () => env.authenticatedContext('u1').database();
  const other = () => env.authenticatedContext('u2').database();

  it('chủ tài khoản tạo và đọc được hồ sơ của mình', async () => {
    await assertSucceeds(me().ref('users/u1/profile').set(profile));
    await assertSucceeds(me().ref('users/u1/profile').get());
  });
  it('người khác và khách không đọc/ghi được', async () => {
    await assertSucceeds(me().ref('users/u1/profile').set(profile));
    await assertFails(other().ref('users/u1/profile').get());
    await assertFails(other().ref('users/u1/profile/name').set('X'));
    await assertFails(anon().ref('users/u1/profile').get());
  });
  it('vai trò phải hợp lệ và không đổi được', async () => {
    await assertFails(me().ref('users/u1/profile').set({ ...profile, role: 'admin' }));
    await assertSucceeds(me().ref('users/u1/profile').set(profile));
    await assertFails(me().ref('users/u1/profile/role').set('coach'));
  });
  it('chặn tên rỗng, trường lạ, ngưỡng góc sai', async () => {
    await assertFails(me().ref('users/u1/profile').set({ ...profile, name: '' }));
    await assertFails(me().ref('users/u1/profile').set({ ...profile, isAdmin: true }));
    await assertFails(me().ref('users/u1/profile').set({ ...profile, calib: { goodDeg: 120, minDeg: 130, goodRatioMin: 0.8 } }));
  });
});

// ---------------- v2: HLV, buổi tập, mục tiêu, điều khiển thiết bị ----------------
const base = { createdAt: 1, prefs: { unit: 'kg', sound: true }, calib: { goodDeg: 120, minDeg: 45, goodRatioMin: 0.8 } };
const db = (uid: string) => env.authenticatedContext(uid).database();
const seed = (path: string, val: unknown) => env.withSecurityRulesDisabled((ctx) => ctx.database().ref(path).set(val));
/** coach c1 có mã ABC123; học viên s1 đã gắn vào c1; s2 là học viên khác; c2 là HLV khác */
async function seedPeople() {
  await seed('users', {
    c1: { profile: { ...base, name: 'HLV 1', role: 'coach', coachCode: 'ABC123' } },
    c2: { profile: { ...base, name: 'HLV 2', role: 'coach' } },
    s1: { profile: { ...base, name: 'HV 1', role: 'student', coachUid: 'c1' } },
    s2: { profile: { ...base, name: 'HV 2', role: 'student' } },
  });
  await seed('coachCodes/ABC123', 'c1');
  await seed('coaches/c1/students/s1', true);
}
const workout = { startedAt: 1000, fake: true, deviceId: DEV };
const set1 = { startedAt: 1100, endedAt: 1200, weightKg: 8, reps: 10, good: 9, bad: 1, failure: true, failureAt: 1190 };

describe('v2: mã HLV và gắn học viên', () => {
  beforeEach(seedPeople);
  it('HLV đăng ký được mã mới; học viên thì không; mã đã có không ghi đè được', async () => {
    await assertSucceeds(db('c2').ref().update({ 'coachCodes/XYZ789': 'c2', 'users/c2/profile/coachCode': 'XYZ789' }));
    await assertFails(db('s2').ref('coachCodes/QQQ111').set('s2'));
    await assertFails(db('c2').ref('coachCodes/ABC123').set('c2'));
  });
  it('mã phải đúng dạng 6 ký tự in hoa/số', async () => {
    await assertFails(db('c2').ref('coachCodes/abc').set('c2'));
  });
  it('học viên gắn mình vào HLV bằng một lần update', async () => {
    await assertSucceeds(db('s2').ref().update({ 'users/s2/profile/coachUid': 'c1', 'coaches/c1/students/s2': true }));
  });
  it('không gắn được vào người không phải HLV, hay thêm học viên khác', async () => {
    await assertFails(db('s2').ref('users/s2/profile/coachUid').set('s1'));
    await assertFails(db('s2').ref('coaches/c1/students/s2').set(true)); // hồ sơ chưa trỏ về c1
    await assertFails(db('s2').ref('coaches/c1/students/s1').set(true));
  });
  it('chỉ HLV đọc danh sách học viên của mình', async () => {
    await assertSucceeds(db('c1').ref('coaches/c1/students').get());
    await assertFails(db('c2').ref('coaches/c1/students').get());
    await assertFails(db('s1').ref('coaches/c1/students').get());
  });
  it('học viên đọc được TÊN HLV của mình (không đọc được cả hồ sơ); người khác thì không', async () => {
    await assertSucceeds(db('s1').ref('users/c1/profile/name').get());
    await assertFails(db('s1').ref('users/c1/profile').get());
    await assertFails(db('s2').ref('users/c1/profile/name').get());
  });
  it('HLV đọc được hồ sơ học viên của mình, không đọc được người khác', async () => {
    await assertSucceeds(db('c1').ref('users/s1/profile').get());
    await assertFails(db('c1').ref('users/s2/profile').get());
    await assertFails(db('c2').ref('users/s1/profile').get());
  });
});

describe('v2: buổi tập', () => {
  beforeEach(async () => {
    await seedPeople();
    await seed('workouts/s1/w1', { ...workout, sets: { a: set1 } });
  });
  it('chủ tạo buổi, thêm set, kết thúc với tổng kết', async () => {
    await assertSucceeds(db('s1').ref('workouts/s1/w2').set(workout));
    await assertSucceeds(db('s1').ref('workouts/s1/w2/sets/b').set(set1));
    await assertSucceeds(db('s1').ref('workouts/s1/w2').update({
      endedAt: 2000,
      summary: { sets: 1, reps: 10, good: 9, bad: 1, volumeKg: 72, goodRatio: 0.9, reachedFailure: true, effective: true, adviceId: 'keep' },
    }));
  });
  it('chặn dữ liệu sai: số kí ≤ 0, trường lạ, kết thúc trước khi bắt đầu', async () => {
    await assertFails(db('s1').ref('workouts/s1/w1/sets/c').set({ ...set1, weightKg: 0 }));
    await assertFails(db('s1').ref('workouts/s1/w1/sets/c').set({ ...set1, hack: 1 }));
    await assertFails(db('s1').ref('workouts/s1/w1/endedAt').set(10));
  });
  it('HLV của học viên đọc được và ghi nhận xét; HLV khác và học viên khác thì không', async () => {
    await assertSucceeds(db('c1').ref('workouts/s1').get());
    await assertSucceeds(db('c1').ref('workouts/s1/w1/coachNote').set({ text: 'Tốt', at: 5 }));
    await assertFails(db('c2').ref('workouts/s1').get());
    await assertFails(db('s2').ref('workouts/s1').get());
    await assertFails(db('c2').ref('workouts/s1/w1/coachNote').set({ text: 'X', at: 5 }));
  });
  it('HLV không sửa được set; học viên không tự viết nhận xét HLV', async () => {
    await assertFails(db('c1').ref('workouts/s1/w1/sets/a/reps').set(99));
    await assertFails(db('s1').ref('workouts/s1/w1/coachNote').set({ text: 'Tự khen', at: 5 }));
  });
  it('chủ xoá được buổi (vd. buổi Fake)', async () => {
    await assertSucceeds(db('s1').ref('workouts/s1/w1').remove());
  });
});

describe('v2: mục tiêu', () => {
  beforeEach(seedPeople);
  it('học viên và HLV của mình đặt được; HLV khác thì không', async () => {
    await assertSucceeds(db('s1').ref('goals/s1').set({ perWeek: 3, sets: 3, reps: 10, setBy: 's1' }));
    await assertSucceeds(db('c1').ref('goals/s1').set({ targetKg: 10, targetGoodReps: 8, deadline: 9, setBy: 'c1' }));
    await assertFails(db('c2').ref('goals/s1').set({ perWeek: 3, setBy: 'c2' }));
  });
  it('setBy phải là người ghi; giá trị phải hợp lệ', async () => {
    await assertFails(db('s1').ref('goals/s1').set({ perWeek: 3, setBy: 'c1' }));
    await assertFails(db('s1').ref('goals/s1').set({ perWeek: 0, setBy: 's1' }));
  });
});

describe('v2: điều khiển thiết bị', () => {
  const ctl = (uid: string, at: unknown = { '.sv': 'timestamp' }) => ({ uid, workoutId: 'w1', setId: 'a', at });
  const cmd = { action: 'start', setId: 'a', at: { '.sv': 'timestamp' } };
  beforeEach(seedPeople);
  it('giữ quyền và gửi lệnh cùng lúc khi thiết bị trống', async () => {
    await assertSucceeds(db('s1').ref(`devices/${DEV}`).update({ control: ctl('s1'), command: cmd }));
  });
  it('người khác không chiếm quyền khi đang có người giữ (chưa quá 2 phút)', async () => {
    await seed(`devices/${DEV}/control`, ctl('s1', Date.now()));
    await assertFails(db('s2').ref(`devices/${DEV}`).update({ control: ctl('s2'), command: cmd }));
    await assertFails(db('s2').ref(`devices/${DEV}/command`).set(cmd));
  });
  it('quá 2 phút không tín hiệu thì người khác lấy được quyền', async () => {
    await seed(`devices/${DEV}/control`, ctl('s1', Date.now() - 180000));
    await assertSucceeds(db('s2').ref(`devices/${DEV}`).update({ control: ctl('s2'), command: cmd }));
  });
  it('không giả danh người khác trong control; lệnh phải hợp lệ', async () => {
    await assertFails(db('s1').ref(`devices/${DEV}/control`).set(ctl('s2')));
    await seed(`devices/${DEV}/control`, ctl('s1', Date.now()));
    await assertFails(db('s1').ref(`devices/${DEV}/command`).set({ ...cmd, action: 'reboot' }));
  });
  it('ack chỉ thiết bị ghi', async () => {
    const ack = { setId: 'a', state: 'recording', at: 1 };
    await assertSucceeds(device().ref(`devices/${DEV}/ack`).set(ack));
    await assertFails(db('s1').ref(`devices/${DEV}/ack`).set(ack));
  });
  it('người giữ quyền nhả quyền được', async () => {
    await seed(`devices/${DEV}/control`, ctl('s1', Date.now()));
    await assertSucceeds(db('s1').ref(`devices/${DEV}/control`).remove());
  });
});

describe('phiên v8 theo tài khoản', () => {
  for (const path of ['v8Live', 'v8Sessions']) {
    it(path + ' chỉ chủ sở hữu ghi; HLV đã liên kết đọc được', async () => {
      const db = (uid:string) => env.authenticatedContext(uid).database();
      await env.withSecurityRulesDisabled(ctx => ctx.database().ref('users/student/profile').set({coachUid:'coach'}));
      const key = 'users/student/' + path + '/run01';
      await assertSucceeds(db('student').ref(key).set({duration:10}));
      await assertSucceeds(db('coach').ref(key).get());
      await assertFails(db('other').ref(key).get());
      await assertFails(anon().ref(key).get());
      await assertFails(db('coach').ref(key).set({duration:20}));
    });
  }
});
