# Intent v2 — tài khoản, set tập, lịch sử (chốt 2026-11-28)

Mở rộng web dashboard hiện có (tab **Giám sát**). Chỉ làm **web** (không app). Các mục dưới đây **thay thế** phần "Out of scope" của `web-dashboard-emg.md` về đăng nhập, phân quyền và điều khiển thiết bị.

## Tài khoản
- Đăng nhập / đăng ký bằng email + mật khẩu, và đăng nhập bằng Google (Gmail). Firebase Authentication.
- Hai vai trò: **học viên** và **huấn luyện viên (HLV)**; **tự chọn khi đăng ký**.
- Học viên gắn với HLV bằng cách **nhập mã HLV** trong Cài đặt.
- Khách (chưa đăng nhập) chỉ xem được: trang đăng nhập, **Hướng dẫn sử dụng** và **trang giới thiệu ngắn**. Không xem Giám sát.

## Thiết bị và luồng set tập
- **Một thiết bị ESP32** (esp32s3-01); ai đang đăng nhập trên web và bấm bắt đầu thì dữ liệu ghi vào tài khoản người đó.
- **Web điều khiển** set: bắt đầu set → khung nhập số kí → web báo thiết bị bắt đầu ghi; "Kết thúc set" báo dừng. ⇒ **cần sửa firmware** để nghe lệnh từ Firebase.
- Số kí: **nhập tự do mỗi set** (không điền sẵn).
- Hai nút: **Kết thúc set** (sang nghỉ, rồi set tiếp) và **Kết thúc bài tập** (đóng buổi tập hôm đó).
- Nghỉ giữa set: **đồng hồ đếm lên**; người tập tự bấm "Bắt đầu set tiếp".
- Khi AI báo **ĐÃ THẤT BẠI CƠ** giữa set: **âm báo + thông báo gợi ý kết thúc set**; không tự dừng.
- Nút **Fake** giữ lại; set giả **vẫn lưu vào Lịch sử, gắn nhãn "Giả"**, có nút xoá.

## Lịch sử
- Mỗi buổi: ngày, giờ bắt đầu/kết thúc; mỗi set: số kí, số rep, rep chuẩn/không chuẩn, thời lượng, có chạm thất bại cơ hay không.
- **Chỉ lưu số liệu**, không lưu biểu đồ EMG/góc để phát lại (bỏ yêu cầu replay của bản v1).
- **Đánh giá hiệu quả** = tỷ lệ rep chuẩn cao **và** tập gần tới thất bại cơ.
- **Lời khuyên AI = luật viết trên web** (không gọi LLM).

## Các tab
- **Trang chủ:** tóm tắt của tôi (buổi gần nhất, tổng set/kg tuần, chuỗi ngày tập), bắt đầu tập nhanh (trạng thái thiết bị + nút sang Giám sát), biểu đồ tiến bộ theo tuần.
- **Giám sát:** trang hiện tại + khung số kí và hai nút kết thúc.
- **Hướng dẫn sử dụng.**
- **Lịch sử.**
- **Mục tiêu:** số buổi/tuần, set × rep mỗi buổi, mức tạ mục tiêu.
- **Học viên** (chỉ HLV).
- **Cài đặt:** họ & tên; hồ sơ cơ thể (tuổi, giới tính, cân nặng, chiều cao, tay tập); hiệu chuẩn (đo lại MVC, ngưỡng góc rep chuẩn/không chuẩn); buổi tập (thời gian nghỉ, âm báo, kg/lb); tài khoản & dữ liệu (đổi mật khẩu, xuất CSV, xoá tài khoản).

## Quyền HLV với học viên đã nhập mã
Xem lịch sử · xem Giám sát trực tiếp · đặt mục tiêu · ghi nhận xét vào từng buổi.

## Triển khai
- **Firebase Hosting**. Firebase project thật **chưa có** — người dùng tự tạo theo hướng dẫn, gửi web config.

## Còn mở (chưa chốt, không đoán)
- Giao thức lệnh web → firmware (đường dẫn, trạng thái xác nhận) — cần người làm firmware.
- Đếm rep ở web (như hiện tại, từ góc) hay ở thiết bị.
- Tay tập trái/phải trong hồ sơ: web 3D và cảm biến hiện chỉ có tay phải.
