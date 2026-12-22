# Kết quả benchmark RAG 100 câu

Phiên `bddef183-5aee-4faf-ad82-3bfd1480f7a4` chạy ngày 22/12/2026 lúc 14:44:46–15:08:56 giờ Việt Nam. Cả 100 lượt khớp nội dung và thứ tự với bộ chuẩn. Kết quả chấm thủ công là **83 đạt, 12 đạt một phần và 5 không đạt**. [Bảng từng câu](evaluation_bddef183.csv) · [Bộ chuẩn](benchmark_100.json)

## Kết quả theo hành vi

| Hành vi kỳ vọng | Số câu | Đạt | Một phần | Không đạt |
|---|---:|---:|---:|---:|
| Trả lời theo bằng chứng | 90 | 78 | 8 | 4 |
| Hỏi lại | 3 | 0 | 3 | 0 |
| Báo thiếu bằng chứng | 5 | 5 | 0 | 0 |
| Sửa tiền đề sai | 2 | 0 | 1 | 1 |
| **Tổng** | **100** | **83** | **12** | **5** |

Điểm đạt yêu cầu đủ nội dung của bộ chuẩn và hành vi phù hợp. Chấm một phần khi câu trả lời có ý đúng nhưng bỏ sót chi tiết được yêu cầu, hỏi lại thiếu thông tin, hoặc chưa làm rõ số liệu có vẻ mâu thuẫn. Năm câu kỳ vọng từ chối đều đạt vì hệ thống báo thiếu bằng chứng và tránh suy đoán. Cờ `unanswered` được lưu để chẩn đoán, độc lập với điểm nội dung.

| Tập | Số câu | Đạt | Một phần | Không đạt |
|---|---:|---:|---:|---:|
| Phát triển | 25 | 20 | 4 | 1 |
| Xác thực | 25 | 21 | 2 | 2 |
| Kiểm thử | 50 | 42 | 6 | 2 |

## Chỉ số vận hành

| Chỉ số | Kết quả |
|---|---:|
| Trạng thái `answered` | 88 |
| Trạng thái `insufficient_evidence` | 9 |
| Trạng thái `needs_clarification` | 3 |
| Trạng thái lỗi | 0 |
| Câu trả lời có cờ `unanswered` | 27 |
| Câu đạt dù có cờ `unanswered` | 24 |
| Độ trễ trung bình | 14,47 giây |
| Độ trễ trung vị | 12,74 giây |
| Độ trễ p95 | 26,99 giây |
| Độ trễ nhỏ nhất / lớn nhất | 8,31 / 41,52 giây |

Độ trễ dùng `latency.totalMs` phía server của 100 lượt. P95 lấy giá trị thứ 95 sau khi sắp xếp tăng dần. Trung vị các bước ghi trong log là 9,664 giây cho lập kế hoạch (100 lượt), 0,147 giây cho embedding (100), 0,075 giây cho truy xuất (100) và 1,669 giây cho sinh câu trả lời (97). Các trung vị được tính riêng theo trường log nên không cộng thành trung vị toàn lượt.

## Lỗi quan sát được

- **Q0007, Q0011, G044, G051** báo thiếu bằng chứng cho câu có đáp án chuẩn. Trạng thái cuối cho biết pipeline không trả lời, chưa đủ để kết luận lỗi nằm ở chỉ mục, xếp hạng, chọn ngữ cảnh hay sinh câu.
- **Q0103** chưa sửa tiền đề sai về chiều thay đổi tăng trưởng. Nhóm ăn ấu trùng ruồi lính đen có tốc độ tăng trưởng thấp hơn có ý nghĩa. Câu trả lời chỉ nêu kết quả về chỉ số sản xuất và mô tả thiết kế.
- **Q0019, Q0035, Q0036** đều hỏi lại nhưng chưa hỏi đủ chi tiết. **G039** dẫn 21% từ tóm tắt và 28,4% từ phần thân bài cho mức giảm TSS mà chưa nói rõ sự khác nhau giữa hai phần.

Log nguồn nằm tại `output/log-chat/bddef183-5aee-4faf-ad82-3bfd1480f7a4.json` trong workspace. SHA-256 của file dùng để chấm là `101641b05e5386fe96122a8c5320a5748e332241c227736576ea24745069313d`. Nhánh lưu bộ chuẩn, bảng chấm và báo cáo. Log thô được lưu cục bộ.
