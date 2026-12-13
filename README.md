# EMG v8 — phần cứng và Web của nhóm

Mở **thư mục có `platformio.ini`** trong VS Code. Đây là một dự án gồm firmware ESP32-S3, dịch vụ thu USB chạy trên máy Windows và Web của nhóm. Mục **Giám sát → ESP32 + hai IMU · v8 USB** hiển thị phiên v8 ngay trong Web. Xuất phát từ commit `ec10282bfddc19e06db06a35abf4061a4d02ac46` của repo nhóm và gói `EMG_v8_All_in_One_Restored`. Mô hình người của v8 nằm ở `web/public/models/v8.glb`.

Bản cập nhật tham chiếu tính góc Bước 2 từ hướng trọng lực của mỗi IMU và hiển thị góc trên Web. Nếu bạn đã nạp firmware từ gói tích hợp trước, chỉ cần dừng dịch vụ cũ và chạy dịch vụ trong thư mục mới. Có thể thử ngay trên địa chỉ cục bộ. Để hiển thị chỉ báo góc trên tên miền của nhóm, cần cập nhật cả bản build Web đang phát hành.

## 1. Chạy thử ngay sau khi giải nén

Gói ZIP đã có Web biên dịch sẵn trong `web/dist`. Với Windows có Python 3.12, mở terminal PowerShell ở **thư mục gốc** và chạy lần đầu:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r .\device\requirements.txt
.\.venv\Scripts\python.exe -c "import numpy, scipy, serial; print(numpy.__version__, scipy.__version__, serial.VERSION)"
```

Thư viện nằm trong `.venv\Lib\site-packages` của chính thư mục này. Mỗi lần đo, khởi động dịch vụ và để terminal mở:

```powershell
.\.venv\Scripts\python.exe .\device\web_server.py
```

- **Thử ngay, kể cả khi chưa đăng nhập hoặc chưa có ESP32** — mở [màn hình đo cục bộ](http://127.0.0.1:8765/v8.html), chọn **Mô phỏng v8 → Bắt đầu**. Đợi tín hiệu, góc khuỷu và các rep xuất hiện. Khi phiên kết thúc, bấm **Tải toàn bộ dữ liệu và kết quả phiên**.
- **Dùng giao diện tài khoản của nhóm** — mở [Web nhóm trên máy này](http://127.0.0.1:8765/), đăng nhập, vào **Giám sát**, chọn **ESP32 + hai IMU · v8 USB**. Bản Web dựng sẵn dùng dự án Firebase của nhóm cho tài khoản và tính năng trực tuyến. Nếu Firebase chặn đăng nhập bằng Google trên miền cục bộ, dùng môi trường phát triển ở mục 7 để kiểm thử tài khoản.
- **Đo qua trang HTTPS của nhóm** — làm theo mục 3 khi bản Web tích hợp đã được phát hành. Trên máy cắm USB vẫn chạy dịch vụ Python. Các cửa sổ giao diện đều ở trình duyệt.

## 2. Nạp firmware trong VS Code

Cài extension PlatformIO IDE. Mở thư mục gốc, đợi PlatformIO tải platform, framework và toolchain lần đầu. Chọn **PlatformIO → Project Tasks → s3_uart → General → Build**, sau đó **Upload** khi đã cắm cáp dữ liệu vào cổng CH340 của bo. Đóng Serial Monitor trước khi mở phiên đo. Nếu bo đã chạy đúng firmware v8 này thì có thể chuyển thẳng đến bước chọn COM trên Web.

| Phần cứng | Thiết lập trong firmware kèm theo |
|---|---|
| Bo | ESP32-S3, board `esp32-s3-devkitc-1`, flash 16 MB, PSRAM OPI |
| EMG | MyoWare RAW tại GPIO4, ADC danh định 20.000 mẫu/s, giá trị theo ADC counts |
| MPU bắp tay | SDA GPIO41, SCL GPIO42, địa chỉ I²C `0x68` |
| MPU cẳng tay/cổ tay | SDA GPIO10, SCL GPIO11, địa chỉ I²C `0x69` |
| Đường truyền | USB–UART CH340, tốc độ nạp 460800, dữ liệu khi đo 921600 baud |
| IMU | Hai bus riêng; firmware thăm FIFO danh định 50 lần/s/cảm biến, gửi thời điểm đọc và thông tin mất mẫu |

**Khi gắn điện cực lên người**, làm theo MyoWare 2.0 Quick Start Guide: máy bàn cần bộ cách ly USB. Với laptop không có bộ cách ly, dùng pin, rút sạc và ngắt dock/màn hình hoặc thiết bị khác nối với điện lưới. [Hướng dẫn kết nối của SparkFun](https://learn.sparkfun.com/tutorials/getting-started-with-the-myoware-20-muscle-sensor-ecosystem/arduino-example-1-analog-read---single-sensor)

Chọn đúng cổng trong Device Manager → Ports (COM & LPT). Số COM có thể đổi khi cắm sang cổng khác. Nếu Upload nhận nhầm cổng, sửa `upload_port` trong `platformio.ini` theo máy của bạn. Cổng thu được chọn riêng trên Web.

## 3. Dùng trang đã deploy để điều khiển phần cứng

Cần phát hành **cả hai trang do Vite build** từ thư mục `web`. Trang thử nghiệm cũ chỉ có mã của nhóm cho đến khi bản dựng tích hợp được phát hành.

Trên máy cắm CH340, chạy từ thư mục gốc. Ví dụ dưới dùng tên miền Firebase Hosting được nêu trong repo:

```powershell
.\.venv\Scripts\python.exe .\device\web_server.py --allow-origin https://emg-muscle-failure.web.app
```

1. Trên **chính máy này**, mở trang HTTPS của nhóm bằng Chrome hoặc Edge, đăng nhập, vào **Giám sát**. Nếu nhóm dùng tên miền khác, thay đối số bằng đúng phần `https://tên-miền` lấy từ thanh địa chỉ. Trang cũng hiển thị lệnh khớp với địa chỉ đang mở.
2. Chọn **ESP32 + hai IMU · v8 USB → Kết nối dịch vụ đo**. Nếu được hỏi, cho phép trang truy cập mạng cục bộ. Web gọi dịch vụ lắng nghe tại `127.0.0.1:8765`. Nút **Dò cổng** cập nhật danh sách.
3. Chọn **ESP32 · CH340**, chọn COM, điền mã người tập và tải tạ (kg) nếu muốn. Bấm **Bắt đầu**. Để ghi dữ liệu huấn luyện Borg theo từng người, hãy điền mã người tập.
4. Người xem trên máy khác đăng nhập với tài khoản có quyền, mở **Lịch sử**. Nếu học viên bật **Chia sẻ chỉ số trực tiếp với HLV**, HLV đã liên kết chọn học viên đó → Lịch sử để thấy thời gian, góc, RMS, MAV, MNF, MDF và số rep cập nhật khoảng 2 giây/lần. Mô hình 3D và biểu đồ đầy đủ chạy ở trình duyệt của máy đo. Chế độ chia sẻ kết thúc khi dừng phiên; trạng thái cũ quá 15 giây được ẩn.

Dịch vụ chỉ nghe trên loopback. Nên mở một tab điều khiển trên máy đo. Các tab dùng cùng dịch vụ sẽ nhìn cùng một phiên, và chỉ một phiên được sở hữu cổng USB tại mỗi thời điểm. Nút chọn nguồn khóa trong phiên để tránh đổi nhầm. Máy gắn CH340 có thể tiếp tục ghi khi chuyển sang trang khác; quay lại Giám sát để kết thúc và tải kết quả.

## 4. Lấy tham chiếu tay phải và đo curl

Giữ hai IMU yên khi DMP khởi động. Khi đã có hai dòng IMU hợp lệ và đủ mẫu ổn định, nút đầu tiên được mở. Giữ yên khoảng một giây tại mỗi tư thế trước khi bấm:

1. **T-pose** — dang tay phải thẳng sang bên ngang vai, duỗi khuỷu và bấm **1 · T-pose**.
2. **Hạ tay 45°** — từ T-pose, hạ cả cánh tay đang duỗi sang bên về phía hông. Đọc góc **Bắp tay** và **Cẳng tay** theo thời gian thực, đưa cả hai vào khoảng 25–75° với chênh lệch tối đa 15°. Nhắm khoảng 40–50°, giữ yên khoảng 1 giây rồi bấm **2 · Hạ tay 45°**. Nếu nút bị khóa vì mất cặp IMU, kiểm tra trạng thái cảm biến bên dưới. Nếu thao tác bị từ chối, lý do hiện cạnh nút tham chiếu. Bạn có thể thử lại riêng Bước 2.
3. **Đưa tay ra trước** — trở lại T-pose, đưa cả tay duỗi thẳng ra trước ngang vai, lòng bàn tay úp, giữ yên và bấm **3 · Đưa tay ra trước**.

Sau khi mô hình nhận tư thế, **buông tay duỗi cạnh thân, giữ yên khoảng 2 giây** để khối đếm rep lấy góc trung tính. Sau đó mới bắt đầu curl. Ba tư thế trên là tham chiếu hướng của hai IMU. Phân tích xu hướng EMG tích lũy các pha nâng có thể so sánh trong lúc tập. Nút **Lấy lại tham chiếu** bắt đầu lại quá trình đặt hướng. Bản v8 vẫn có tùy chọn hiệu chuẩn nhanh.

## 5. Đọc màn hình và kết quả

| Khối | Dữ liệu hiển thị |
|---|---|
| Chuyển động | Mô hình người v8 nhận hai quaternion cho bắp tay và cẳng tay phải. Biểu đồ góc dùng thời gian thiết bị, góc gập khuỷu, độ lệch bắp tay, đỉnh gập và điểm kết thúc hạ. Đoạn thiếu cặp IMU hợp lệ được ngắt trên biểu đồ. |
| Sóng EMG | EMG RAW và EMG đã lọc 20–450 Hz; chọn toàn phiên hoặc 10 giây gần nhất. Đường toàn phiên giữ cực trị để giảm tải khi vẽ. Dữ liệu gốc nằm trong `capture.bin`. |
| Miền thời gian | RMS, MAV, đỉnh RMS 50 ms trong pha nâng; bảng đặc trưng có trung bình, min, max, độ lệch chuẩn, phương sai, WL, IEMG, độ lệch và độ nhọn. |
| Miền tần số | Phổ PSD Welch, MNF, MDF, công suất dải, entropy phổ, bản đồ phổ theo thời gian 60 giây. Cửa sổ EMG 0,5 s, bước 0,1 s, đoạn Hann 0,25 s, chồng lấn 50%. PSD có đơn vị ADC²/Hz. |
| Từng rep | ROM, góc đỉnh, thời gian gập/duỗi, vận tốc gập, đặc trưng EMG, chất lượng EMG, biên độ, đánh giá và lý do. Có thể nhập Borg CR10 cho rep thật hợp lệ vừa đo. |
| Chất lượng | Mẫu IMU hợp lệ, số gói IMU thiếu từng cảm biến, mẫu FIFO bỏ qua, mẫu EMG thiếu và lỗi CRC. Có thể gặp mất mẫu với phần cứng thật; dùng các bộ đếm khi kiểm tra độ liên tục của đồ thị. |

Các ngưỡng hiện dùng nằm trong `device/config_curl.json`. V8 so sánh tối thiểu 4 pha nâng tương đồng trong cửa sổ 5 rep. Cờ `COMBINED_EMG_TREND` biểu thị xu hướng thử nghiệm khi RMS tăng và MDF giảm đạt ngưỡng cấu hình. Đọc cùng biên độ, chất lượng tín hiệu và tải tạ. `Valid` là chất lượng EMG của rep; `ROMStatus` đánh giá biên độ; đây là hai cột riêng. Cột mức AI có kết quả khi nạp mô hình Borg tương thích và rep đủ điều kiện.

## 6. Kết thúc, tải và đồng bộ

Bấm **Kết thúc** và chờ nút tải xuất hiện. Mục **Kết quả cuối phiên** hiển thị số rep đủ chất lượng, số mẫu, tần số phân tích và kết quả giao điểm RMS hồi cứu khi tính được. Phiên mặc định giới hạn 600 giây theo đồng hồ mẫu. Các file được ghi dần vào `device/recordings/<phiên>/`.

| Dữ liệu | Nơi xem/lưu |
|---|---|
| Dữ liệu đầy đủ tại máy thu | ZIP tải trên Web. Có `capture.bin`, `session.json`, `events.csv` và các bảng `packets.csv`, `features.csv`, `imu.csv`, `angles.csv`, `arm_calibration.csv`, `reps.csv`, `borg.csv` khi phiên phát sinh loại dữ liệu tương ứng. `xu_rms.json` được xuất cuối phiên. |
| Lịch sử tài khoản | Với phiên thật hoàn tất từ mục Giám sát của tài khoản đang đăng nhập, bấm **Lưu phiên thật vào Lịch sử**. Web lưu thời điểm, thời lượng, số rep, chất lượng và hàng kết quả từng rep tại `users/<uid>/v8Sessions/<id>`. Mở **Lịch sử → Thiết bị EMG–IMU v8** và bấm phiên để xem bảng. Lưu lại cùng phiên dùng cùng ID. |
| Chia sẻ đang đo | Khi chủ phiên bật chia sẻ, Web cập nhật các chỉ số tóm tắt tại `users/<uid>/v8Live/<id>`. Quyền đọc của HLV dùng liên kết học viên hiện có. |
| Dữ liệu mô phỏng | Có thể tải ZIP để kiểm tra đường xử lý. Nút lưu vào lịch sử tập thật và nút chia sẻ bị khóa ở chế độ mô phỏng. |
| Sóng thô, quaternion từng mẫu và nhãn Borg | Lưu ở máy thu trong file phiên. Nếu cần phân tích lại hoặc huấn luyện, gửi ZIP kết quả của phiên đã chọn. |

Mốc lưu tài khoản gắn với tab và tài khoản bắt đầu phiên. Hãy bấm lưu trước khi đóng tab hoặc bắt đầu phiên mới. Mất kết nối Internet vẫn có thể ghi trên máy thu nếu dịch vụ đo đang chạy. Nếu trình duyệt chặn truy cập loopback từ trang HTTPS, dùng màn hình cục bộ ở mục 1 để đo và xuất file.

## 7. Dành cho người phát triển Web

- `web/index.html`, `web/src/app.ts` và `web/src/v8Team.ts` tích hợp nguồn v8 trong Giám sát, chia sẻ chỉ số và lịch sử. Dashboard Firebase/Fake cũ vẫn dùng nguồn và bộ đếm của nhóm.
- `web/v8.html`, `web/src/v8.ts`, `web/src/v8Analysis.ts` hiển thị thiết bị, đồ thị và nút tham chiếu. Màn hình đo nhúng cùng origin với ứng dụng. Trang trực tiếp dùng chung mã này.
- `web/src/scene/arm3d.ts` nạp `v8.glb` ở chế độ hai IMU và `body.glb` cho nguồn cũ.
- `device/web_server.py` kết nối trình duyệt với một `CurlWorker`. `device/emg/` giải mã EMG/IMU, lọc và tính đặc trưng, tương quan hai IMU, phân đoạn rep rồi lưu file.
- `src/`, `include/`, `lib/`, `platformio.ini` và `partitions.csv` là phần PlatformIO. Mở đúng thư mục gốc để IDE nhận firmware.

**Build Web từ source.** Dùng Node.js 24 và npm. Từ thư mục gốc:

```powershell
cd web
npm ci
npm test
npm run build
```

Đầu ra là `web/dist` chứa cả `index.html`, `v8.html`, assets và models. Khi chỉ cập nhật Web trên máy đo, build xong thì tải lại trang. Trong Git, `dist` là sản phẩm build được bỏ qua; máy deploy phải chạy build hoặc nhận cả thư mục dist đã build.

**Chạy tài khoản thử nghiệm.** Cài Firebase CLI và Java 21 để chạy emulator. Trong terminal thứ nhất tại `web`, chạy `npm run emu`. Trong terminal thứ hai tại `web`, chạy `npm run dev -- --host 127.0.0.1`. Trong terminal thứ ba ở **thư mục gốc**, chạy:

```powershell
.\.venv\Scripts\python.exe .\device\web_server.py --allow-origin http://127.0.0.1:5173
```

Mở địa chỉ Vite in ra; nếu khác cổng 5173, dùng đúng origin đó cho dịch vụ. `npm run dev` dùng Auth/Database emulator; bản `npm run build` dùng cấu hình Firebase production hiện có của nhóm. `npm run test:rules` tự khởi động database emulator cho bộ kiểm thử, nên dừng emulator đang chiếm cùng cổng trước khi chạy.

**Gộp vào Git.** Từ một bản clone mới của repo nhóm, tạo branch dành cho tích hợp. Chép nội dung folder này vào thư mục gốc của bản clone, bao gồm `.gitignore` và `web/.firebaserc`. So sánh `git status` và `git diff` với thay đổi của đồng đội từ sau commit gốc; merge những thay đổi mới nếu có. Gói ZIP không kèm thư mục `.git`. Kiểm tra có `device/fixtures/demo.bin` và hai file GLB trong commit. Thư viện Python, node_modules, recordings và build cache đã được cấu hình bỏ qua.

**Cập nhật trang công khai.** Cấu hình `web/firebase.json` dùng Hosting public directory `dist`. Bản repo nền chưa có workflow GitHub Actions phát hành Hosting. Nếu nhóm có CI/CD bên ngoài, kiểm tra đúng branch, thư mục làm việc `web`, bước `npm ci` và `npm run build`. Với quy trình thủ công, người có quyền phát hành có thể thử preview channel trước, sau đó triển khai Hosting từ `web` bằng `firebase deploy --only hosting --project emg-muscle-failure`. Đối chiếu rules đang chạy với `web/database.rules.json` khi thử chia sẻ và lưu lịch sử. Gói này không cần thêm service-account key hay mở rộng quyền đọc chung.

## 8. Xử lý nhanh các lỗi thường gặp

| Hiện tượng | Kiểm tra |
|---|---|
| `ModuleNotFoundError: No module named 'numpy'` | Chạy đủ ba lệnh mục 1 ở cùng thư mục, bằng đúng `.\.venv\Scripts\python.exe`. Nếu đã chuyển project, tạo lại venv ở vị trí mới. Gói pip tên `pyserial` được import là `serial`. |
| Vào được Web nhưng không thấy nguồn v8 | Kiểm tra tab Giám sát của bản tích hợp; xác nhận bản build mới có `/v8.html`, thử tải lại trang và kiểm tra bản phát hành Hosting. |
| Không kết nối dịch vụ | Mở `http://127.0.0.1:8765/api/health` trên máy có CH340; bản này trả `emg-team-v8`, version 1. Tắt dịch vụ cũ nếu chiếm cổng. Kiểm tra đúng origin, quyền mạng cục bộ trong trình duyệt và terminal còn mở. |
| Không thấy COM hoặc lỗi Access denied | Dò lại cổng, kiểm tra cáp dữ liệu và driver CH340, đóng Serial Monitor/Plotter hay công cụ đang giữ COM. Sau khi cắm lại, chọn số COM mới. |
| Có EMG nhưng tay 3D đứng yên | Kiểm tra cả hai bộ đếm IMU, địa chỉ I²C và dây SDA/SCL; hoàn tất ba bước khi có dữ liệu mới. Nếu WebGL bị tắt, các đồ thị vẫn dùng được. |
| Có mô hình nhưng chưa có rep | Sau tham chiếu, buông tay ổn định để lấy mốc góc; sau đó thực hiện đủ pha nâng và hạ. So sánh đồ thị góc với thông báo trạng thái và giới hạn trong config. |
| Nút lưu lịch sử bị khóa | Phải bắt đầu phiên ESP32 thật từ Giám sát bằng tài khoản đang dùng, kết thúc thành công rồi lưu khi có kết nối Firebase. |

## 9. Mô hình Borg tùy chọn

Phần DSP, góc, rep và xu hướng v8 chạy với `device/requirements.txt`. Kho không có trọng số Borg huấn luyện trên người của nhóm. Khi đã thu đủ phiên thật có mã người tập và nhãn CR10, có thể chạy:

```powershell
.\.venv\Scripts\python.exe -m pip install -r .\device\requirements-ai.txt
.\.venv\Scripts\python.exe .\device\train_borg.py .\device\recordings --output .\device\borg_model.json
.\.venv\Scripts\python.exe .\device\web_server.py --model .\device\borg_model.json --allow-origin https://emg-muscle-failure.web.app
```

Mỗi lượt đánh giá giữ riêng một người, phần huấn luyện còn lại cần đủ ba mức Borg. Xem ma trận nhầm lẫn và macro-F1 do chương trình xuất trước khi dùng kết quả cho báo cáo.

Tài liệu nền của nhóm nằm trong `SPEC.md` và `docs/`. [Kho mã nhóm](https://github.com/TuanNguyn-11/EMG-Muscle-Failure-AIoT-System) · [Firebase Hosting và GitHub](https://firebase.google.com/docs/hosting/github-integration) · [Quyền truy cập mạng cục bộ của Chrome](https://developer.chrome.com/blog/local-network-access)

## 10. Giao tiếp giữa trang đo và dịch vụ USB

Các đường dẫn dưới đây thuộc dịch vụ trên máy thu, mặc định `http://127.0.0.1:8765`. Các lệnh POST dùng `Content-Type: application/json`. Nên lấy mã `session` từ phản hồi của lệnh bắt đầu và kiểm tra trạng thái xử lý ở `/api/state`.

| Yêu cầu | Dữ liệu / kết quả chính |
|---|---|
| `GET /api/health` và `GET /api/ports` | Kiểm tra `protocol=emg-team-v8`, `version=1`; dò danh sách cổng từ máy gắn thiết bị. |
| `POST /api/start` | Body ví dụ `{"mode":"live","port":"COM6","subject":"P01","load":4.5}`. Trả `ok` và `session`. Dò đúng COM trước khi gọi; chế độ `demo` dùng file mô phỏng trong gói. Bắt đầu thành công ở tầng HTTP có nghĩa dịch vụ đã khởi chạy tác vụ; lỗi Serial phát sinh sau đó hiển thị trong state. |
| `GET /api/state` | Trả trạng thái thu, thời gian của thiết bị, chuỗi EMG thô/lọc trong `trace`, góc theo thời gian trong `trajectory`, đặc trưng và phổ trong `trends`, `waterfall`, `spectrum`; bảng rep, trạng thái DMP và bộ đếm chất lượng. Sau khi kết thúc còn có `summary` và `rmsFit` nếu file kết quả có sẵn. |
| `GET /api/pose` | Tư thế hai đoạn tay dạng quaternion theo thứ tự `w,x,y,z` trong `upper` và `fore`. Mô hình nhận hướng mới khi state của pose là `LIVE`. |
| `POST /api/tpose`, `/api/lower`, `/api/forward` | Gửi `{"session":"<id>"}` ở bước tương ứng. `/api/reset` đặt lại tham chiếu; `/api/quick` bắt đầu phương án hiệu chuẩn nhanh v8. |
| `POST /api/borg` và `POST /api/stop` | Borg cần ID phiên và `score` nguyên từ 0 đến 10. Stop cần ID phiên; chờ `active=false` để file được chốt. |
| `GET /api/results?session=<id>` | Trả ZIP của phiên hiện tại sau khi đóng file. Luôn kiểm tra ID để tránh tải nhầm khi đã mở phiên kế tiếp. Các phiên cũ vẫn có dữ liệu trong recordings. |

Trang đo hỏi state sau mỗi lượt trả lời khoảng 450 ms; các mốc `angle` và `feature` chỉ yêu cầu các hàng mới của cùng phiên. Pose được hỏi riêng khoảng 40 ms/lượt trong khi đo. Đây là nhịp hiển thị; EMG và IMU được thu và xử lý độc lập ở dịch vụ. Mục Lịch sử dùng bản kết quả đã tính của v8 để hiển thị lại.

## 11. Kiểm tra trước khi bàn giao

| Đã chạy | Kết quả |
|---|---|
| Build PlatformIO `s3_uart` | Tạo được firmware cho ESP32-S3. PlatformIO báo flash chương trình 344.633 byte và RAM tĩnh 23.128 byte. |
| Web | TypeScript/Vite build thành công. 82 kiểm thử Web và 35 kiểm thử Firebase Database Rules trên emulator đạt, gồm quyền đọc/ghi dữ liệu v8 của chủ phiên, HLV liên kết và người ngoài. |
| Python | 77 kiểm thử của bộ v8 gốc đạt khi chạy cùng mã xử lý đã tích hợp. Kiểm thử HTTP kèm gói cũng đạt; chạy lại từ gốc bằng `.\.venv\Scripts\python.exe -m unittest discover -s device/tests`. |
| Web với phần cứng giả lập | Chromium, Firebase Auth/Database emulator và cổng serial ảo truyền gói EMG/IMU. Đã thử chuyển nguồn Firebase/Fake, dò và mở cổng, lấy tham chiếu 3 bước, đếm rep, lưu Borg, chia sẻ chỉ số, tải ZIP và mở lại bảng rep từ Lịch sử. |
| Bản build trong ZIP | Với origin HTTPS thử nghiệm được cấp quyền mạng cục bộ, demo 58 giây cho 1.160.000 mẫu EMG và 8 rep. File `capture.bin` tải qua Web trùng từng byte với đầu vào mô phỏng. Mở lại màn hình cục bộ cũng đọc đủ 8 rep. |

Việc chạy trên bo ESP32-S3, hai cảm biến đang đeo, cáp CH340 của nhóm và tên miền production thực tế cần được kiểm tra ở máy đo. Bản này được bàn giao dưới dạng source và Web đã build; việc phát hành thuộc quy trình của nhóm.
