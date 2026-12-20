# Phase 1 · Query Processing

## Luồng xử lý và nguyên nhân gốc

Web và CLI gọi `createRagService().search()` → `hybridSearch()` → `prepareQuery()`. Query Plan cũ ghi phương thức, ngôn ngữ, tối đa sáu cụm từ khóa tiếng Anh và biểu thức lexical. PostgreSQL dùng `lexicalQuery`, reranking tùy chọn dùng `terms`, và bước trả lời dùng `language`. Embedding nhận câu hỏi gốc sau khi bỏ số thứ tự. Session ID trong web chat dùng để ghi log.

Giới hạn của plan cũ thể hiện rõ ở câu 35–36, chỉ còn từ khóa về lượng bổ sung và thí nghiệm. Pipeline không có tín hiệu xác định người dùng đang nói tới thí nghiệm nào nên vẫn chọn một bài. Câu 51–52 đã sinh hai tỷ lệ khác nhau từ hai nghiên cứu khác nhau. Câu 143 xuống tới Generation và model từ chối trả lời vì bằng chứng, dù chỗ cần làm rõ nằm ngay ở câu hỏi. Ở các câu so sánh, danh sách từ khóa phẳng không biểu diễn được chỉ tiêu nào cần có bằng chứng cho mỗi đối tượng.

## Thay đổi

- `rag.ts` mở rộng `QueryPlan` và `prepareQuery()` trong cùng lời gọi Ollama. Plan giữ câu hỏi đã bỏ số thứ tự, ý định, đối tượng, ràng buộc, các yêu cầu bằng chứng và thông tin so sánh. Phần phân tích giữ được trạng thái làm rõ khi danh sách ràng buộc chỉ chứa phần tử rỗng hoặc phần từ khóa kèm theo không hợp lệ. Khi mở đầu câu xác định rõ có nhiều nghiên cứu và model đã tách hai vế, plan ghi phạm vi giữa các nghiên cứu. `hybridSearch()` trả yêu cầu làm rõ trước embedding khi trạng thái là `clarify`. `verify` vẫn đi qua truy xuất để kiểm tra định danh và bằng chứng.
- `rag-prompt.ts` cập nhật `keywordPrompt` để phân tích ý định và tiếp tục tạo từ khóa tiếng Anh.
- `rag-service.ts` trả `needs_clarification` ngay trong `generate()` cho plan cần làm rõ. API và UI chat cùng CLI chuyển câu hỏi làm rõ đến người dùng qua `chat.ts`, `chat.tsx`, `chat-response.ts` và `rag-cli.ts`.
- Khi từ khóa lỗi nhưng phần phân tích hợp lệ, fallback giữ phần phân tích. Plan cũ truyền vào qua `options.queryPlan` và các chế độ dùng từ khóa thủ công, vector-only hoặc tắt tự động giữ đường chạy hiện có.

## Những vấn đề ngoài Phase 1

| Câu | Dấu hiệu trong log cũ |
| --- | --- |
| 15–16 | Câu trả lời lấy nghiên cứu thay thế cho nghiên cứu cửa sông. Các context đã dùng không chứa nguồn cửa sông phù hợp. Cần kiểm tra Retrieval trước khi quy lỗi cho Generation. |
| 31 | Nghiên cứu lên men nằm trong danh sách passage nhưng vắng khỏi context. |
| 32 | Hai nghiên cứu đều có trong context. Câu trả lời nêu hướng lên men nhưng bỏ đầu ra đo được của hướng này. |
| 33–34 | Cùng nghiên cứu xuất hiện trong cả hai context. Câu 33 thiếu phần thử nghiệm dài hạn và log ghi một finding bị hậu kiểm loại. Cần đối chiếu đoạn trích trước khi quy lỗi cho chọn context hay hậu kiểm. |
| 93, 101 | Cả hai nghiên cứu xuất hiện trong context nhưng câu trả lời chỉ bao phủ một. Hai lượt có finding bị hậu kiểm loại. |
| 116 | Context có đúng bài. Kết quả chỉ liệt kê một số chỉ số, bỏ mốc ấu trùng và phân biệt quan sát với giả thuyết. |
| 117 | Context và câu trả lời có hai nghiên cứu. Plan cũ chỉ mã hóa điều kiện dưới dạng từ khóa nên không thể kiểm tra đầy đủ yêu cầu riêng cho từng bài. |

Session ID hiện chỉ phục vụ ghi log. Trường hợp tham chiếu tới lượt trước chỉ được giải quyết nếu câu hỏi đang xử lý có đủ căn cứ. Với lỗi model hoặc JSON không hợp lệ, pipeline tiếp tục dùng fallback cũ và có thể thiếu trạng thái mơ hồ. Trạng thái `verify` là tín hiệu chẩn đoán cho bước sau. Phase này giữ nguyên cách sử dụng passage và prompt trả lời.

## Cách kiểm tra

Bộ kỳ vọng được lập trước khi sửa mã. Dùng vị trí 1-based trong log, bỏ các lượt 149–154 bị lỗi API. Replay đọc Query Plan cũ trực tiếp từ log rồi gọi riêng `prepareQuery()` trên 16 câu chẩn đoán và 10 câu hồi quy. Không gọi API sinh câu trả lời.

Bảy kiểm thử mock bao phủ nhánh dừng trước Retrieval, nhánh `verify` tiếp tục truy xuất, tương thích với plan và tùy chọn cũ, fallback từ khóa, cấu trúc làm rõ lỗi, ngôn ngữ câu hỏi lại và phạm vi giữa nhiều nghiên cứu. Smoke test CLI xác nhận phản hồi làm rõ xuất hiện trong JSON và log chat. Smoke test HTTP xác nhận API trả 200 với câu hỏi làm rõ bằng tiếng Việt. Mỗi smoke test quan sát đúng một lời gọi query. Typecheck và build web đã qua.

```powershell
node --experimental-strip-types --test rag/scripts/query-processing.test.ts
node --experimental-strip-types rag/scripts/replay-query-processing.ts output/log-chat/3538c06f-8e43-472b-b5f5-8b9ba017fc4c.json rag/benchmarks/query-processing-replay.json
```

[Kỳ vọng từng câu](../benchmarks/query-processing-expected.json) · [Query Plan trước và sau từng câu](../benchmarks/query-processing-replay.json)

Ở câu 15, plan cũ có `estuary`, `effluent`, `shrimp farm` và `environmental differences` trong một biểu thức OR. Plan mới ghi `intent: compare`, hai vế cửa sông và nước thải trại tôm, phạm vi `across_studies`, hai tiêu chí môi trường và bằng chứng hiệu quả. Cả hai bản 15–16 ghi `clear` dù kỳ vọng là `verify`.

### Hồi quy

Cả mười câu dưới đây có câu trả lời đúng trong log gốc. Phần này chấm Query Plan. Chất lượng câu trả lời sau khi đổi Query Plan chưa được đo.

| Câu | Query Plan sau sửa |
| --- | --- |
| 1 | Tra cứu vật liệu làm phao tại Cirata. Thiếu “phần lớn” trong phần phân tích, còn trong câu hỏi gốc. |
| 2 | Tra cứu vật liệu làm phao tại Cirata. Thiếu “most” trong phần phân tích, còn trong câu hỏi gốc. |
| 4 | Có cá hồi Đại Tây Dương, Na Uy và hai yêu cầu đếm riêng. |
| 5 | Có Atlantic salmon, Norway và hai yêu cầu đếm riêng. |
| 7 | Phần phân tích giữ cá rô phi bột, phụ gia và cách bố trí bể. Có hồi quy từ khóa tiếng Anh từ `tilapia` thành `carp`. |
| 10 | Giữ `3%`, cá rô phi bột và hai yêu cầu về ảnh hưởng và thành phần cơ thể. |
| 21 | Giữ ruồi lính đen và thành phần thức ăn tôm thẻ. Thiếu mức “một phần” trong phần phân tích. |
| 22 | Giữ nguyên phạm vi thay thế một phần trong yêu cầu bằng chứng. |
| 23 | Giữ probiotic thương mại, nước nuôi tôm thẻ và số lần lặp trên mỗi nghiệm thức. Từ khóa tiếng Anh vẫn khái quát hóa đối tượng thành `shrimp farming`. |
| 24 | Giữ số lần lặp, tôm thẻ và nước nuôi trong phần phân tích. Từ khóa sau sửa bỏ điều kiện nước so với plan cũ. |

### Chẩn đoán

| Câu | Plan cũ | Plan mới và đối chiếu kỳ vọng |
| --- | --- | --- |
| 15 | Có từ khóa về cửa sông, nước thải và khác biệt môi trường. | Đúng ý định, hai vế, hai tiêu chí và phạm vi giữa nghiên cứu. Thiếu sinh vật nuôi dưới dạng đối tượng rõ ràng. Gán `clear` thay cho `verify`. |
| 16 | Có hai môi trường và chủ đề loại bỏ chất dinh dưỡng. | Đúng ý định, hai vế, hai tiêu chí và phạm vi. Gán `clear` thay cho `verify`. |
| 19 | Diễn giải theo “circulatory system” và truy xuất một bài cụ thể. | Có `clarify` và chỉ tiêu tăng trưởng. Câu hỏi lại hiểu “hệ tuần hoàn” theo hướng sinh lý, thiếu nhóm đối chứng. Từ khóa dùng fallback. |
| 31 | Có hai phương pháp, hướng tận dụng và đầu ra trong từ khóa. | Giữ hai phương pháp. Gán `lookup` và thiếu yêu cầu bằng chứng cho từng vế. |
| 32 | Có hai phương pháp và đầu ra trong từ khóa. | Có hai vế, hai tiêu chí và phạm vi giữa nghiên cứu. |
| 33 | Có hai loại thử nghiệm, thời gian và chỉ tiêu trong từ khóa. | Đúng so sánh cùng nghiên cứu, đủ hai tiêu chí. Không giữ rõ tôm mysid trong phần phân tích, từ khóa dùng “mysis shrimp”. |
| 34 | Có hai thử nghiệm và hai tiêu chí dưới dạng từ khóa. | Đúng phạm vi cùng nghiên cứu, giữ tôm mysid và tách hai tiêu chí. |
| 35 | Từ khóa lượng bổ sung và thí nghiệm. | Hỏi thí nghiệm nào, trước Retrieval. |
| 36 | Từ khóa lượng bổ sung và thí nghiệm. | Hỏi thí nghiệm nào, trước Retrieval. |
| 51 | Từ khóa tỷ lệ sống, nhóm tốt nhất và tôm. | Hỏi thêm phạm vi thí nghiệm hoặc xử lý, trước Retrieval. |
| 52 | Từ khóa tỷ lệ sống, nhóm tốt nhất và tôm. | Hỏi thêm phạm vi thí nghiệm hoặc xử lý, trước Retrieval. |
| 93 | Từ khóa chứa tên hai nghiên cứu, cá và chỉ tiêu sinh học. | Giữ tên và chỉ tiêu chính, nhưng gán `lookup` và thiếu yêu cầu theo từng nghiên cứu. |
| 101 | Từ khóa có hai thử nghiệm, giai đoạn sống và giới hạn đối chiếu. | Giữ hai thử nghiệm, giai đoạn sống và giới hạn đối chiếu. Gán `lookup`, chưa có phạm vi và tiêu chí so sánh riêng. |
| 116 | Có từ khóa về nitơ, độ đục, ấu trùng và cơ chế. | Gán `compare` thay cho tổng hợp. Có yêu cầu liên hệ với mốc phát triển và phân biệt quan sát với giả thuyết. Vẫn dùng “turbidity” thay cho chất rắn lơ lửng. |
| 117 | Có hai loại thử nghiệm và điều kiện nghiên cứu trong từ khóa. | Giữ hai vế và điều kiện nước nuôi, thực địa. Gán sai phạm vi cùng nghiên cứu và chưa nêu rõ yêu cầu bằng chứng theo từng vế. |
| 143 | Từ khóa phần trăm cải thiện và phương pháp mới. | Trả `clarify` cho chỉ tiêu cải thiện. Danh sách thiếu thông tin vẫn bỏ sót định danh phương pháp. |

### Chỉ số

Chấm thủ công độ bao phủ theo kỳ vọng đã lưu. Chấp nhận cách diễn đạt tương đương trong trường phân tích hoặc từ khóa. Điểm bao phủ thực thể ghi nhận đối tượng xuất hiện trong plan, kể cả khi một từ khóa khác mâu thuẫn, như câu 7. Điểm ràng buộc chỉ xét chín câu có ràng buộc riêng trong kỳ vọng. Query Plan giữ nguyên nội dung câu hỏi ở cả 26 ca replay.

| Tiêu chí | Log cũ | Replay |
| --- | --- | --- |
| Ý định đúng | Chưa có trường ý định | 22/26. Sai ở 31, 93, 101, 116. |
| Bao phủ đủ đối tượng | 16/23 qua từ khóa | 19/23. Chưa đủ ở 15, 19, 33 và 116. |
| Ràng buộc trong phân tích hoặc từ khóa | 6/9 | 6/9. Thiếu “phần lớn” ở 1–2 và “một phần” ở 21 ngoài câu hỏi gốc. |
| Phát hiện trường hợp cần hỏi lại | 0/6 lượt được chặn | 6/6 cần hỏi lại, 0/20 câu còn lại bị chặn. Chấm ba trạng thái chính xác đạt 24/26 do 15–16 thiếu `verify`. |
| Tiêu chí và phạm vi so sánh | Có tiêu chí rời trong từ khóa, chưa có cấu trúc theo từng vế | 6/10 câu có đủ tiêu chí trong trường so sánh. 5/9 câu có phạm vi đúng trong số câu có kỳ vọng phạm vi. |
| Nhất quán Việt–Anh | Chưa có ý định và trạng thái để đối chiếu. Hai câu 51–52 dẫn tới hai nghiên cứu khác nhau. | 4/4 cặp trùng ý định và trạng thái. Hai cặp 35–36 và 51–52 nhất quán về phần cần làm rõ. Hai cặp còn lại có chênh lệch về độ bao phủ đối tượng. |

### Chi phí và độ trễ

Mỗi lượt tự động vẫn dùng một lời gọi Ollama cho Query Processing. Ngân sách đầu ra tối đa của bước này tăng từ 256 lên 1.024 token. Trong 26 lượt replay, trung vị thực tế là 1.274 token đầu vào và 144 token đầu ra, với P95 tương ứng là 1.288 và 219. Log cũ không có token count để tính mức tăng cho toàn bộ tập. Số lời gọi API Generation trong replay là 0.

Trung vị `queryMs` trong log cũ là 2,54 giây, P95 là 3,12 giây. Replay đo theo thời gian đã trôi qua có trung vị 20,40 giây và P95 28,85 giây. Một phần replay chạy hai lô cùng lúc trên một Ollama nên có thời gian chờ hàng đợi. Các số này phản ánh điều kiện chạy đã ghi, chưa đo độ trễ end-to-end sau sửa.

Đo đối chứng tuần tự trên cùng Ollama với prompt từ khóa cũ và prompt mới cho ba câu cho thấy phần phân tích mở rộng cũng tăng độ trễ khi không có hai lô chạy cùng lúc.

| Câu | Query cũ | Query mới | Token đầu vào cũ → mới | Token đầu ra cũ → mới |
| --- | --- | --- | --- | --- |
| 2 | 2,18 s | 7,98 s | 166 → 1.265 | 35 → 107 |
| 15 | 2,91 s | 15,65 s | 189 → 1.288 | 51 → 204 |
| 52 | 3,23 s | 10,33 s | 165 → 1.264 | 33 → 118 |
