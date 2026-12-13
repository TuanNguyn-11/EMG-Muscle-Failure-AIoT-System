import { initializeApp } from 'firebase/app';
import { browserLocalPersistence, browserSessionPersistence, connectAuthEmulator, indexedDBLocalPersistence, initializeAuth } from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase } from 'firebase/database';

// Khi dev dùng project "demo-emg": tiền tố demo- khiến SDK chỉ chạy với emulator, không chạm project thật.
const config = import.meta.env.DEV
  ? { projectId: 'demo-emg', apiKey: 'demo', authDomain: 'demo-emg.firebaseapp.com', databaseURL: 'https://demo-emg-default-rtdb.firebaseio.com' }
  : // cấu hình web công khai của project thật (bảo vệ dữ liệu là việc của database.rules.json, không phải giấu config)
    {
      apiKey: 'AIzaSyA_VYF6ybuYjj9K4vKgapD6CVO7kbYl99U',
      authDomain: 'emg-muscle-failure.firebaseapp.com',
      databaseURL: 'https://emg-muscle-failure-default-rtdb.asia-southeast1.firebasedatabase.app',
      projectId: 'emg-muscle-failure',
      storageBucket: 'emg-muscle-failure.firebasestorage.app',
      messagingSenderId: '313484430788',
      appId: '1:313484430788:web:689db1fad0d867f5c3e891',
    };

const app = initializeApp(config);
export const db = getDatabase(app);
// Như getAuth() nhưng không gắn popupRedirectResolver: bộ đăng nhập Google (iframe ~130 KB) chỉ nạp khi người dùng bấm, xem account.ts / settings.ts.
export const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence] });
auth.languageCode = 'vi';
if (import.meta.env.DEV) {
  connectDatabaseEmulator(db, '127.0.0.1', 9000);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}

export const DEVICE_ID = 'esp32s3-01';
