# Tasks: Web dashboard giám sát EMG

Lệnh chạy từ thư mục `web/`. Mọi task phải giữ `npm test` và `npm run build` xanh.

## Phase 1: Foundation

- [x] **T1: Scaffold `web/` + schema** — S
  - Acceptance: Vite + TS strict chạy được `npm run dev`; `schema.ts` có kiểu + `parseLive/parseProcessed/parseRawChunk/parseMeta` trả `null` cho bản ghi thiếu/sai kiểu; `firebase.ts` nối emulator khi dev.
  - Verify: `npm test` (test schema), `npm run build`.
  - Files: `web/package.json`, `web/vite.config.ts`, `web/tsconfig.json`, `web/src/schema.ts`, `web/tests/schema.test.ts`, `web/firebase.json`
  - Deps: —

- [x] **T2: Simulator** — S
  - Acceptance: `npm run simulate` tạo phiên mới (meta có `rmsRef`), ghi `live` + `processed` 10 Hz, `raw` 4 gói/s × 250 mẫu, chu kỳ curl ~3 s (góc 0→140°, RMS theo góc), `label` lên 1 sau N đợt và giữ nguyên; Ctrl+C ghi `endedAt` + `summary`.
  - Verify: Emulator UI thấy đủ các nút; mọi bản ghi qua được `schema.ts` (test dùng chung hàm sinh dữ liệu).
  - Files: `web/tools/simulate-device.ts`, `web/tools/signal.ts`, `web/tests/signal.test.ts`
  - Deps: T1

- [x] **T3: Database rules** — S
  - Acceptance: đọc công khai; chỉ uid thiết bị ghi được; validate kiểu cho `live`, `processed`, `raw`, `meta`.
  - Verify: `npm run test:rules`.
  - Files: `web/database.rules.json`, `web/tests/rules.test.ts`
  - Deps: T1

- [ ] **T4: Spike chọn model 3D** — S, rủi ro cao, cần người dùng
  - Acceptance: có 1 model được chọn, ghi rõ nguồn + license; đã xác nhận (trong three.js editor hoặc Blender) có xương khuỷu phải và mesh/vùng biceps phải tách được; kích thước sau nén ước < 10 MB.
  - Verify: ghi kết quả vào `web/public/models/CREDITS.md`; người dùng duyệt.
  - Files: `web/public/models/CREDITS.md`, `web/tools/blender/prepare_body.py`
  - Deps: —
  - Tiến độ (2026-11-18): **đã chọn MakeHuman (CC0) + Blender**; script tách `biceps_r` + xuất GLB đã viết (mới kiểm cú pháp, chưa chạy với Blender). Chờ người dùng xuất FBX và chạy script.

### Checkpoint A
- [ ] Test + rules test + build xanh · simulator chạy · model đã chọn · **push lần đầu**

## Phase 2: Live

- [x] **T5: Live charts** — M
  - Acceptance: 3 biểu đồ uPlot cửa sổ 10 s (EMG thô, RMS, góc) cập nhật từ simulator; raw dùng `limitToLast`; banner "Thiết bị không gửi dữ liệu" khi `live.t` cũ > 2 s.
  - Verify: `npm test` (ringBuffer), kiểm tay ≥ 30 fps trên laptop.
  - Files: `web/index.html`, `web/src/live.ts`, `web/src/charts.ts`, `web/src/ringBuffer.ts`, `web/tests/ringBuffer.test.ts`
  - Deps: T2

- [x] **T6: 3D khung tạm + màu cơ + nhãn AI** — M
  - Acceptance: `arm3d.ts` với `setElbowAngle()`/`setBicepsIntensity()`; `color.ts` theo SPEC; `label.ts` chốt một chiều; nhãn hiển thị tách khỏi màu cơ.
  - Verify: `npm test` (color, label latch, phép quay khuỷu sai < 1°), kiểm tay với simulator.
  - Files: `web/src/scene/arm3d.ts`, `web/src/color.ts`, `web/src/label.ts`, `web/tests/color.test.ts`, `web/tests/label.test.ts`
  - Deps: T2

- [x] **T7: Model glb thật** — M
  - Xong 2026-11-20: cánh tay phải của nhóm (repo Đồ án 1) → `tools/blender/export_arm.py` → body.glb 1.7 MB; gập = xoay xương `ForeArm`, trục tính từ hình học lúc nạp; `MAT_Biceps` đổi màu. Lỗi nạp → console.warn và giữ người dựng bằng khối (chưa có thông báo trên giao diện); tên xương để ngay trong arm3d.ts thay vì modelConfig.ts. Chưa thử trên Android.
  - Acceptance: `GLTFLoader` nạp `body.glb`; `modelConfig.ts` khai báo tên xương/mesh; chỉ biceps đổi màu; tạ gắn vào bàn tay phải; lỗi nạp model hiện thông báo rõ.
  - Verify: kiểm tay với simulator trên desktop + Android; `npm run build`.
  - Files: `web/src/scene/arm3d.ts`, `web/src/scene/modelConfig.ts`, `web/public/models/body.glb`, `web/public/models/CREDITS.md`
  - Deps: T4, T6

### Checkpoint B
- [ ] Demo live với simulator · người dùng duyệt

## Phase 3: History

- [~] **T8: Danh sách phiên** — S — *thay bằng T15 (v2)*
  - Acceptance: `session.html` không có `id` → danh sách phiên mới nhất trước (thời điểm, thời lượng, có/không thất bại cơ); bấm vào mở phát lại.
  - Verify: kiểm tay sau 2–3 lần chạy simulator.
  - Files: `web/session.html`, `web/src/history.ts`
  - Deps: T1

- [~] **T9: Phát lại phiên** — M — *bỏ (v2: lịch sử chỉ lưu số liệu)*
  - Acceptance: tải processed + raw của phiên; play/pause/tua; biểu đồ + 3D đồng bộ theo timeline; mốc `failureAtMs` trên trục thời gian.
  - Verify: `npm test` (hàm timeline: chọn mẫu theo thời điểm), kiểm tay phiên 10 phút.
  - Files: `web/src/history.ts`, `web/src/timeline.ts`, `web/tests/timeline.test.ts`
  - Deps: T5, T7, T8

### Checkpoint C
- [ ] Phát lại phiên 10 phút đồng bộ

## Phase 4: Deploy

- [~] **T10: Deploy** — S — *gộp vào T21 (v2); project `emg-muscle-failure` đã tạo, web config đã gắn*
  - Acceptance: hosting + rules deploy thành công; tài khoản thiết bị tạo trong Firebase Auth; README hướng dẫn chạy; kiểm lại giới hạn gói Spark.
  - Verify: mở URL hosting trên điện thoại, chạy simulator trỏ vào project thật.
  - Files: `web/.firebaserc`, `README.md`
  - Deps: T3, T9

### Checkpoint D
- [ ] SPEC success criteria đạt (trừ #5 chờ firmware)

## Phase 5: v2 — tài khoản, set tập, lịch sử, HLV ([docs/SPEC-v2.md](../docs/SPEC-v2.md))

- [x] **T11: Khung SPA + điều hướng** — M — *xong 2026-11-28: `router.ts` (có test), `app.ts`; Giám sát nạp lười khi mở tab*
  - Acceptance: hash router; thanh tab theo vai trò; trang Giám sát hiện tại chuyển thành một route không đổi hành vi; trang Giới thiệu + Hướng dẫn cho khách.
  - Files: `web/src/app.ts`, `web/src/router.ts`, `web/src/pages/*`, `web/index.html`
- [x] **T12: Đăng nhập / đăng ký / Google** — M — *xong 2026-11-28; Google popup chưa thử được trong khung trình duyệt của app (cần Chrome thật); rules `users/{uid}` + 4 test đã làm sớm (phần của T13)*
  - Acceptance: email+mật khẩu, Google popup, quên mật khẩu; đăng ký chọn vai trò; tạo `users/{uid}/profile`; chặn route khi chưa đăng nhập; chạy trên auth emulator.
  - Deps: T11
- [x] **T13: Quy tắc bảo mật v2 + test** — M — *xong 2026-11-28: 32 test rules (HLV, buổi tập, mục tiêu, control/command/ack); bỏ đọc công khai*
  - Acceptance: mọi luật trong SPEC-v2 có test trên emulator (chủ, HLV của mình, HLV khác, khách, thiết bị).
  - Deps: T12
- [x] **T14: Luồng set trên Giám sát** — L — *xong 2026-11-28: `workout.ts` (test), `workoutUi.ts`; thử buổi Fake 2 set + lệnh start/stop trên emulator. Chưa: khôi phục buổi dở khi tải lại trang; ngưỡng rep từ Cài đặt (T16)*
  - Acceptance: khung số kí, Bắt đầu/Kết thúc set, Kết thúc bài tập, đồng hồ nghỉ đếm lên, âm báo + gợi ý khi thất bại cơ; ghi `control`/`command`; lưu set/buổi; Fake lưu `fake: true`.
  - Deps: T12, T13
- [x] **T15: Lịch sử + chấm hiệu quả + lời khuyên** — M — *xong 2026-11-28: `advice.ts` (6 test), `history.ts`; danh sách, chi tiết, xoá buổi Giả; `summary.adviceId` lưu khi kết thúc buổi*
  - Acceptance: danh sách buổi, chi tiết set, nhãn "Giả" + xoá; `advice.ts` (bảng luật) có unit test.
  - Deps: T14
- [x] **T16: Cài đặt** — M — *xong 2026-11-28: `settings.ts`, `csv.ts` (test), `RepCounter` nhận ngưỡng (test); thử lưu/đổi mật khẩu/xoá tài khoản trên emulator. Mã HLV để ở T18; xoá tài khoản xoá hẳn lịch sử (SPEC v2 câu hỏi mở 2)* — hồ sơ, cơ thể, hiệu chuẩn (ngưỡng đưa vào `RepCounter`), kg/lb, âm báo, đổi mật khẩu, xuất CSV, xoá tài khoản. Deps: T12
- [x] **T17: Mục tiêu** — S — *xong 2026-11-28: `goals.ts` (5 test), `goalsPage.ts`; tiến độ chỉ tính buổi thật; Giám sát hiện Set n/mục tiêu. Trang chủ ở T19* — buổi/tuần, set × rep, mức tạ; hiện tiến độ trên Giám sát và Trang chủ. Deps: T15
- [x] **T18: HLV** — M — *xong 2026-11-28: `coach.ts`, `studentsPage.ts`; mã HLV, liên kết/bỏ liên kết, tab Học viên, xem Lịch sử/Mục tiêu qua `?u=`, nhận xét, Giám sát báo ai đang dùng thiết bị; đăng xuất tải lại trang* — mã HLV, tab Học viên, xem lịch sử/giám sát, ghi nhận xét, đặt mục tiêu. Deps: T13, T15, T17
- [x] **T19: Trang chủ** — S — *xong 2026-11-28: `stats.ts` (5 test), `homePage.ts`; thiết bị, 4 ô tuần này, buổi gần nhất + lời khuyên, cột khối lượng 8 tuần* — tóm tắt tuần, chuỗi ngày, bắt đầu nhanh, biểu đồ tiến bộ. Deps: T15
- [x] **T20: Hướng dẫn sử dụng + Giới thiệu** — S — *xong 2026-11-28: 9 mục + câu hỏi thường gặp; mục lục cuộn không đổi hash*. Deps: T11
- [x] **T21: Deploy** — S — *xong 2026-11-28: rules + hosting lên https://emg-muscle-failure.web.app (đọc ẩn danh bị chặn ở mọi nhánh). Còn: Action URL email đặt lại mật khẩu, tài khoản thiết bị trong `config/deviceUids` (cùng F1)* — rules + hosting lên `emg-muscle-failure`; bật miền cho Google sign-in. Deps: tất cả
- [ ] **F1 (firmware, ngoài web):** đọc `devices/{id}/command`, ghi `ack`, gắn `setId` vào `live`.

### Checkpoint E
- [ ] Buổi Fake 3 set → Lịch sử đúng; HLV thấy học viên; rules test qua
