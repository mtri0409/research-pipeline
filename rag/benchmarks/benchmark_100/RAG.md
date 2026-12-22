# Báo cáo kỹ thuật RAG

Phiên web `bddef183-5aee-4faf-ad82-3bfd1480f7a4` ngày 22/12/2026 chạy đủ 100 câu tiếng Việt và tiếng Anh. Bộ mô phỏng đọc câu hỏi từ `questions.json`. Việc chấm đối chiếu với `benchmark_100.json`, gồm đáp án, các ý cần có và tham chiếu bằng chứng. [Câu hỏi](questions.json) · [Bộ chuẩn](benchmark_100.json) · [Báo cáo số liệu](RESULTS.md)

## Luồng xử lý

```mermaid
flowchart TD
    UI["Chat hoặc mô phỏng 100 câu"] --> API["POST /api/chat"]
    API --> PLAN["Phân tích câu hỏi và lập kế hoạch tìm kiếm"]
    PLAN -->|"Cần làm rõ"| ASK["Trả câu hỏi làm rõ"]
    PLAN -->|"Đủ rõ"| SEARCH["Tìm theo từ khóa và vector"]
    SEARCH --> RANK["Hợp nhất, xếp hạng và mở rộng đoạn lân cận"]
    RANK --> CTX["Chọn ngữ cảnh và đánh mã trích đoạn"]
    CTX --> GEN["Sinh JSON có dẫn chứng qua Puter"]
    GEN --> CHECK["Kiểm tra bằng chứng, số liệu và độ đầy đủ"]
    CHECK -.->|"Tối đa hai lượt tìm bổ sung"| SEARCH
    CHECK --> LOG["Lưu kết quả và cập nhật checkpoint"]
    ASK --> LOG
```

1. **Lập kế hoạch truy vấn.** Ollama với `qwen3:4b` phân tích ngôn ngữ, mục đích, đối tượng, yêu cầu và ràng buộc. Hệ thống tạo từ khóa tìm kiếm tiếng Anh để truy xuất tài liệu khoa học và giữ tên, số, đơn vị cần đối chiếu. Code có đường dự phòng qua Puter và OpenRouter khi bước lập kế hoạch cục bộ gặp lỗi, cùng đường trích từ khóa trực tiếp. Khi xác nhận cần hỏi lại, pipeline trả câu hỏi làm rõ và bỏ qua truy xuất. [Lập kế hoạch](../../src/server/rag/rag.ts#L336) · [Cấu hình dịch vụ](../../src/server/rag/rag-service.ts)
2. **Tìm kiếm lai.** PostgreSQL lưu tài liệu, đoạn theo chỉ mục và metadata trang, mục, DOI. Nhánh từ khóa dùng `tsvector` tiếng Anh, chỉ mục GIN và `ts_rank`. Nhánh ngữ nghĩa dùng embedding `qwen3-embedding:0.6b` 1.024 chiều, khoảng cách cosine và chỉ mục HNSW của pgvector. Hai nhánh lấy tối đa 60 và 24 ứng viên tương ứng. [Lược đồ](../../src/server/rag/schema.ts) · [Truy vấn lai](../../src/server/rag/rag.ts#L525)
3. **Hợp nhất và xếp hạng.** Reciprocal Rank Fusion cộng `1 / (60 + hạng)` từ mỗi nhánh có kết quả. Nhờ dùng thứ hạng, có thể kết hợp hai nhánh có thang điểm khác nhau. Với câu phức hợp, pipeline có thể tạo tới tám truy vấn con để phủ đối tượng, chỉ tiêu và ràng buộc. Kết quả trùng được gộp theo ID đoạn. Khi bật xếp hạng theo độ phủ, điểm kết hợp RRF đã chuẩn hóa, độ phủ từ khóa có trọng số theo độ hiếm và độ khớp cụm yêu cầu. Khi so sánh nhiều nghiên cứu, hệ thống có thể giữ chỗ cho đoạn từ từng nghiên cứu và lấy thêm đoạn lân cận cùng tài liệu. [Thuật toán xếp hạng](../../src/server/rag/rag-retrieval.ts)
4. **Chọn ngữ cảnh.** Phiên chạy dùng ngân sách 4.096 token và tối đa 12 đoạn. Hệ thống ưu tiên đoạn phù hợp, có thể lọc ứng viên ngữ nghĩa yếu và giữ kết quả từ khóa mạnh. Ngữ cảnh chia thành các trích đoạn có ID như `S1.3` để mô hình trả lời kèm vị trí bằng chứng chính xác. [Chọn ngữ cảnh](../../src/server/rag/rag.ts#L781)
5. **Sinh và kiểm tra câu trả lời.** Web dùng Puter với `infron:deepseek/deepseek-v4.1-flash-1017:free` và hồ sơ `baseline`. Mô hình trả JSON theo schema gồm các phát hiện, ID trích đoạn và phần chưa trả lời. Hậu xử lý đối chiếu ID, kiểm tra số và đơn vị với bằng chứng, và có thể yêu cầu rà lại phát hiện. Với câu phức hợp thiếu bằng chứng ở lần đầu, pipeline có thể thử trích bằng chứng trước trên cùng ngữ cảnh. [Prompt và kiểm tra số](../../src/server/rag/rag-generation.ts) · [Sinh câu trả lời](../../src/server/rag/rag.ts#L1639)
6. **Kiểm tra độ đầy đủ.** Pipeline so độ phủ từ của từng phần cần trả lời với nội dung đã sinh, dùng ngưỡng mặc định 0,34. Tối đa hai lượt truy xuất hẹp có thể bổ sung phát hiện mới và ánh xạ lại ID nguồn khi gộp. Cách so từ có thể bỏ qua đáp án diễn đạt khác từ khóa của yêu cầu. Bảng chấm ghi nhận 24 câu đạt vẫn có cờ `unanswered`. [Kiểm tra độ phủ](../../src/server/rag/rag.ts#L1334) · [Truy xuất bổ sung](../../src/server/rag/rag.ts#L1476)

## Chạy và tiếp tục mô phỏng

- Chạy `npm.cmd run dev` trong thư mục `rag` trên Windows. Chat cần PostgreSQL đã có dữ liệu và chỉ mục, Ollama, cùng cấu hình Puter. Các tên biến được khai báo trong dịch vụ. [Cấu hình dịch vụ](../../src/server/rag/rag-service.ts)
- Màn hình chat gửi câu hỏi tuần tự. Server kiểm tra mỗi câu theo số thứ tự và mã phiên, tuần tự hóa yêu cầu cùng phiên trong tiến trình và chỉ công bố checkpoint sau khi lưu. File tạm được đổi tên vào file log đích sau khi ghi xong.
- Khi tiếp tục, UI lấy số lượt đã lưu qua `GET /api/chat?simulation=<sessionId>` và gửi câu kế tiếp. Server xác nhận dãy câu đã lưu khớp bộ hiện hành và bỏ qua yêu cầu gửi lại câu đã lưu. Checkpoint đếm lượt được lưu, kể cả lượt báo lỗi. [Màn hình chat](../../src/routes/chat.tsx) · [API](../../src/routes/api/chat.ts) · [Log và checkpoint](../../src/server/rag/chat-log.ts)
