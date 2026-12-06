# Spec v2: Tài khoản, set tập, lịch sử, HLV

> Trạng thái: **NHÁP 2026-11-28 — chờ duyệt.** Nguồn yêu cầu: [intent/web-v2-accounts-sets-history.md](intent/web-v2-accounts-sets-history.md).
> Bản này **thay** các giả định 2 (thiết bị tự bắt đầu phiên) và 8 (web không đăng nhập) của [SPEC.md](../SPEC.md), và **bỏ** phát lại biểu đồ trong lịch sử. Phần còn lại của SPEC.md (live, 3D, biểu đồ, Fake, palette) vẫn giữ.

## Giả định (sửa ngay nếu sai)

1. Một thiết bị `esp32s3-01`, **một người dùng điều khiển tại một thời điểm**: người bấm "Bắt đầu set" giữ quyền thiết bị đến khi "Kết thúc bài tập" (hoặc 2 phút không có tín hiệu từ web).
2. **Rep được đếm trên web** từ góc khuỷu như hiện tại (`RepCounter`, ngưỡng lấy từ Cài đặt). Thiết bị chỉ gửi `live` như v1.
3. Firmware sẽ đọc `devices/{id}/command` và chỉ gửi dữ liệu khi đang có set (xem Hợp đồng lệnh). **Người làm firmware cần duyệt mục này.**
4. Tay tập trong hồ sơ chỉ để ghi nhận; cảm biến và mô hình 3D vẫn là **tay phải**.
5. Gói Firebase Spark, project `emg-muscle-failure`, RTDB ở `asia-southeast1`. Dev vẫn dùng emulator `demo-emg`.

## Objective

Người tập đăng nhập, bắt đầu từng set với số kí tạ, nghỉ giữa set, kết thúc bài tập; web lưu lại và chấm hiệu quả kèm lời khuyên. HLV theo dõi học viên của mình.

### Luồng một buổi tập (tab Giám sát)

1. Chưa có buổi → nút **Bắt đầu buổi tập**.
2. Mỗi set: khung **Số kí tạ** (nhập tự do, bắt buộc, > 0, kg hoặc lb theo Cài đặt) → **Bắt đầu set** → web ghi lệnh `start` → đếm rep, 3D, biểu đồ như hiện tại.
3. Trong set: nếu AI báo `ĐÃ THẤT BẠI CƠ` → âm báo (nếu bật) + thông báo "Đã tới thất bại cơ — nên kết thúc set".
4. **Kết thúc set** → lệnh `stop`, lưu kết quả set → màn nghỉ: tóm tắt set vừa xong + **đồng hồ đếm lên** + nút **Bắt đầu set tiếp** (mở lại khung số kí, ô trống).
5. **Kết thúc bài tập** (bấm được cả trong set lẫn lúc nghỉ; nếu đang trong set thì lưu set đó trước) → lưu tổng kết, chấm hiệu quả, chuyển sang chi tiết buổi trong Lịch sử.
6. **Fake** chạy đúng luồng trên nhưng không gửi lệnh tới thiết bị; buổi được lưu với `fake: true` (nhãn "Giả", xoá được).

### Chấm hiệu quả (luật, không LLM)

- `goodRatio = rep chuẩn / tổng rep` của cả buổi; **đạt** nếu ≥ `goodRatioMin` (mặc định 80%, chỉnh trong Cài đặt).
- **Gần thất bại cơ**: có ít nhất một set chạm `label = 1`.
- Hiệu quả = cả hai đạt. Lời khuyên chọn theo bảng luật trong `src/advice.ts` (ví dụ: tỷ lệ chuẩn thấp → "giảm tạ hoặc chậm lại"; không chạm thất bại cơ và tỷ lệ chuẩn cao → "tăng tạ hoặc thêm rep"; chạm thất bại cơ ngay set 1 → "tạ quá nặng"). Bảng luật có unit test.

## Tabs và quyền

| Tab | Khách | Học viên | HLV |
|---|---|---|---|
| Giới thiệu ngắn, Hướng dẫn sử dụng | ✔ | ✔ | ✔ |
| Đăng nhập / Đăng ký (email, Google) | ✔ | | |
| Trang chủ: tóm tắt tuần, chuỗi ngày tập, bắt đầu nhanh, biểu đồ tiến bộ theo tuần | | ✔ | ✔ (của mình) |
| Giám sát | | ✔ | ✔ + xem trực tiếp học viên |
| Lịch sử (buổi → set, đánh giá, lời khuyên, nhận xét HLV) | | ✔ | ✔ |
| Mục tiêu: buổi/tuần, set × rep mỗi buổi, mức tạ mục tiêu (kg, số rep chuẩn, hạn) | | ✔ | ✔ đặt cho học viên |
| Học viên: danh sách, buổi gần nhất, mở lịch sử/giám sát, ghi nhận xét | | | ✔ |
| Cài đặt (bảng dưới) | | ✔ | ✔ |

Cài đặt: họ & tên · hồ sơ cơ thể (tuổi, giới tính, cân nặng, chiều cao, tay tập) · hiệu chuẩn (MVC, góc rep chuẩn mặc định 120°, góc tối thiểu 45°, `goodRatioMin`) · buổi tập (âm báo bật/tắt, kg/lb) · tài khoản (mã HLV để nhập — học viên; mã của tôi — HLV; đổi mật khẩu; xuất CSV; xoá tài khoản). Đăng ký chọn vai trò **Học viên / HLV**.

Điều hướng: SPA, hash route (`#/home`, `#/monitor`, `#/history`, `#/history/{workoutId}`, `#/goals`, `#/students`, `#/settings`, `#/guide`, `#/about`, `#/login`) để chạy được trên Firebase Hosting không cần cấu hình rewrite.

## Hợp đồng dữ liệu v2 (thêm vào cây hiện có)

```
users/{uid}/profile      { name, role: "student"|"coach", createdAt,
                           body?: { age, sex, weightKg, heightCm, arm: "R"|"L" },
                           prefs: { unit: "kg"|"lb", sound: bool },
                           calib: { mvc?, goodDeg: 120, minDeg: 45, goodRatioMin: 0.8 },
                           coachUid?  (học viên), coachCode? (HLV) }
coachCodes/{code}: coachUid                 ← HLV tạo 1 lần; học viên đọc để tra mã
coaches/{coachUid}/students/{studentUid}: true   ← học viên tự thêm khi nhập mã
workouts/{uid}/{workoutId}   { startedAt, endedAt|null, fake, deviceId,
                               summary?: { sets, reps, good, bad, volumeKg, goodRatio, reachedFailure, effective, adviceId } ,
                               coachNote?: { text, at } }
workouts/{uid}/{workoutId}/sets/{setId}  { startedAt, endedAt, weightKg, reps, good, bad, failure, failureAt? }
goals/{uid}   { perWeek?, sets?, reps?, targetKg?, targetGoodReps?, deadline?, setBy }
devices/{id}/control   { uid, workoutId, setId|null, at }   ← "ai đang giữ thiết bị"
devices/{id}/command   { action: "start"|"stop", setId, at } ← web ghi; firmware đọc
devices/{id}/ack       { setId, state: "recording"|"idle", at } ← firmware ghi xác nhận
```

- Khối lượng lưu theo **kg**; lb chỉ là hiển thị (`1 lb = 0.45359237 kg`).
- `sessions/` và `sessionData/` của v1 giữ cho dữ liệu thiết bị; `live` thêm trường `setId` để web gắn dữ liệu vào đúng set.

### Quy tắc bảo mật (database.rules.json, có test)

- `users/$uid`, `workouts/$uid`, `goals/$uid`: chủ tài khoản đọc/ghi; **HLV của người đó** (`users/$uid/profile/coachUid === auth.uid`) được đọc, được ghi `goals/$uid` và `workouts/$uid/*/coachNote`.
- `role` chỉ ghi được lúc tạo hồ sơ; `coachUid` chỉ ghi được giá trị có trong `coachCodes`.
- `devices/$id/control|command`: người đăng nhập ghi được khi `control` trống, quá 2 phút, hoặc là của chính mình. `ack`, `live`, `sessions`: chỉ thiết bị ghi (như v1). **Bỏ quyền đọc công khai** của v1: phải đăng nhập mới đọc `devices`.

## Tech stack bổ sung

- `firebase/auth` (cùng SDK 13): email/password, Google (popup), `sendPasswordResetEmail`.
- Không thêm thư viện UI/router; biểu đồ tiến bộ dùng lại uPlot.

## Boundaries

- **Luôn:** test quy tắc bảo mật trên emulator cho mọi đường dữ liệu mới; mật khẩu chỉ đi qua Firebase Auth.
- **Hỏi trước:** đổi hợp đồng lệnh thiết bị; mở quyền đọc công khai; xoá dữ liệu người dùng hàng loạt.
- **Không bao giờ:** commit service account; lưu mật khẩu; để RTDB ghi công khai.

## Success Criteria

- Đăng ký email và Google đều tạo `users/{uid}/profile` với vai trò đã chọn; khách bị chặn khỏi các tab cần đăng nhập.
- Một buổi Fake 3 set → Lịch sử hiện đúng 3 set (kg, rep, chuẩn/không chuẩn, thất bại cơ), nhãn "Giả", đánh giá + lời khuyên khớp bảng luật.
- Học viên nhập mã → HLV thấy học viên trong tab Học viên, xem được lịch sử, ghi nhận xét, đặt mục tiêu; HLV khác không đọc được.
- Toàn bộ test quy tắc bảo mật và unit test qua; build qua; deploy lên `emg-muscle-failure.web.app`.

## Open Questions

1. Firmware: đồng ý hợp đồng `command`/`ack` ở trên? Thiết bị phản hồi trong bao lâu thì web coi là mất kết nối?
2. Xoá tài khoản: xoá luôn toàn bộ lịch sử, hay giữ lịch sử ẩn danh cho HLV?
3. Biểu đồ tiến bộ ở Trang chủ: trục là **khối lượng (kg × rep chuẩn)** theo tuần — đúng ý chưa?
