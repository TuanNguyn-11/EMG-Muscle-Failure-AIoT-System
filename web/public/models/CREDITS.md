# Nguồn model 3D

## body.glb — người toàn thân, vật liệu `biceps_r` ở bắp tay phải

- **File gốc:** `new_human_Tpose_Rigged.blend` (nhóm cung cấp; để ở `Do_an_2/models-src/`, không đưa lên Git).
- **Tác giả:** bạn của nhóm (điền tên) tự dựng trong Blender, cho nhóm dùng trong đồ án; không kèm giấy phép công khai — hỏi tác giả trước khi dùng ở nơi khác.
- **Lưu ý:** lưới trong file tên "Sketchfab Model" (tên Blender tự đặt khi nhập mô hình tải từ Sketchfab). Nếu tác giả dựng từ một mô hình gốc tải về, cần ghi thêm nguồn và giấy phép của mô hình gốc đó.
- **Xương:** Rigify metarig (62 xương: `upper_arm.R`, `forearm.R`, `hand.R`, ngón tay…), tư thế chữ T.
- **Xử lý:** `web/tools/blender/prepare_body.py --bones upper_arm.R --min-weight 0.2 --span 0.3,0.9 --front 0.5`
  tách vùng bắp tay phải (275 mặt) thành vật liệu `biceps_r`, xuất GLB (~1.2 MB, 33k tam giác).
- **Trên web** (`src/scene/arm3d.ts`): hạ hai tay từ tư thế chữ T, ngửa lòng bàn tay phải, nắm các ngón quanh tạ;
  trục gập khuỷu tính từ hướng bắp tay và cẳng tay lúc nạp.
