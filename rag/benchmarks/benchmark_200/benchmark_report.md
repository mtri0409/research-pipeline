# Bộ 200 câu mô phỏng chat

| Hạng mục | Giá trị |
|---|---|
| Số record | 200 |
| Câu độc lập về ngữ nghĩa | 170 |
| Cặp Việt–Anh | 30 |
| Tiếng Việt / tiếng Anh | 140 / 60 |
| Loại A / B / C / D / E / F / G / H | 30 / 30 / 20 / 30 / 25 / 25 / 20 / 20 |
| Easy / medium / hard | 60 / 90 / 50 |
| Development / validation / test | 50 / 50 / 100 |
| Answer / clarify / correct premise / abstain | 180 / 6 / 4 / 10 |

Mở `/chat` và bấm **Chạy mô phỏng 200 câu**. Trang gọi cùng hàm gửi tin nhắn với thao tác nhập tay và đợi phản hồi của từng câu trước khi gửi câu tiếp theo. Tin nhắn và phản hồi xuất hiện trong cuộc trò chuyện. Mỗi lượt mô phỏng dùng một session ID riêng. Nút **Dừng mô phỏng** hủy chờ phản hồi ở trình duyệt và dừng việc gửi các câu còn lại. Mỗi lần bấm chạy sẽ bắt đầu từ câu đầu tiên.

Hai mươi record Batch 1 giữ đáp án chuẩn và Gold Evidence đã đối chiếu. 180 record bổ sung phục vụ mô phỏng gửi câu hỏi và có trạng thái `QUESTION_ONLY`. Các đáp án, bằng chứng và độ phủ index của 180 record đó chưa được xác thực. Nhãn độ khó của phần bổ sung dựa trên thao tác chứng cứ dự kiến. Phần kiểm tra trùng so văn bản chuẩn hóa trong bộ và với bộ 50 câu cũ. Số câu độc lập được tính sau khi gộp các cặp song ngữ có chủ đích.

[Bộ 200 record](benchmark_200.json) · [Danh sách câu hỏi](questions_200.md) · [Phân bổ và kiểm tra](validation_report.json) · [Gold Evidence Batch 1](batch_01_validation.json)
