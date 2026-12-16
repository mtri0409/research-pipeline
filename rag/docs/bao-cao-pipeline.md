# Báo cáo kỹ thuật pipeline RAG

## Nhiệm vụ

`rag/` cung cấp luồng hỏi đáp trên kho bài báo khoa học đã được nạp vào PostgreSQL. Pipeline tìm các đoạn liên quan, chọn đoạn có thể làm bằng chứng, gửi cùng bộ đoạn cho các model sinh câu trả lời rồi hậu kiểm trích dẫn. Kết quả cho phép truy ngược mỗi ý về bài báo, DOI, mục, trang và đoạn trích khi có metadata tương ứng.

Đầu vào khi chạy là câu hỏi tiếng Việt hoặc tiếng Anh. Đầu ra gồm kết quả riêng cho từng model, các ý trả lời và nguồn hỗ trợ. Nếu một câu hỏi được trả lời một phần, kết quả có thể ghi phần thiếu trong `unanswered`. Khi không còn finding hợp lệ, pipeline trả `insufficient_evidence`.

Khâu chuẩn bị dữ liệu nằm ở [research/pipeline/ingest_semantic_chunks.py](../../research/pipeline/ingest_semantic_chunks.py). Script ingestion đưa tài liệu, chunk và embedding vào PostgreSQL. Khâu hỏi đáp sử dụng dữ liệu đã nạp để tạo embedding truy vấn và tra cứu.

## Luồng xử lý một câu hỏi

```mermaid
flowchart TD
    A["Câu hỏi hoặc phiên chat"] --> B["src/cli/rag-cli.ts đọc cấu hình và gọi hybridSearch"]
    B --> C["Ollama tạo từ khóa tiếng Anh"]
    B --> D["Ollama tạo vector truy vấn 1.024 chiều"]
    C --> E["PostgreSQL Full-text Search"]
    D --> F["pgvector tìm chunk gần về ngữ nghĩa"]
    E --> G["Hợp nhất hạng bằng RRF"]
    F --> G
    G --> H["Xếp lại theo độ phủ từ khóa nếu bật --rerank"]
    H --> I["Chọn context và gắn ID cho từng đoạn"]
    I --> J["Ollama, OpenRouter và Puter chạy song song"]
    J --> K["Hậu kiểm riêng cho từng phản hồi"]
    K --> L["Câu trả lời, trích dẫn hoặc trạng thái thiếu bằng chứng"]
```

### 1. Nhận câu hỏi và lập truy vấn

CLI nhận một câu từ đối số hoặc mở phiên chat. Nó đọc cấu hình từ môi trường tiến trình và tệp `.env` ở gốc repo, sau đó kết nối PostgreSQL. `prepareQuery()` gọi model chat của Ollama để sinh từ một đến sáu từ khóa hoặc cụm từ tiếng Anh, đồng thời giữ số liệu và chữ viết tắt quan trọng từ câu hỏi. `--keywords` cho phép nhập truy vấn từ khóa thủ công. Khi sinh từ khóa lỗi, pipeline dùng các từ trong câu hỏi gốc và ghi cảnh báo.

`embedQuestion()` tạo vector từ câu hỏi gốc bằng `qwen3-embedding:0.6b`. Hàm kiểm tra digest của model trên Ollama và xác nhận vector có 1.024 chiều, để truy vấn cùng không gian embedding với chỉ mục PostgreSQL.

### 2. Truy hồi và xếp hạng

| Nhánh | Cách tìm | Giới hạn mặc định |
| --- | --- | ---: |
| Keyword | PostgreSQL tạo truy vấn bằng `websearch_to_tsquery('english', ...)`, dò `search_vector` rồi chấm bằng `ts_rank_cd`. | 30 chunk |
| Vector | pgvector xếp chunk theo khoảng cách cosine, lọc theo model và digest đã khai báo trong schema. | 12 chunk |
| Hybrid | Reciprocal Rank Fusion (RRF) cộng `1 / (60 + hạng)` từ mỗi nhánh có chứa chunk. | 30 chunk sau hợp nhất |

Tùy chọn `--rerank` của CLI xếp lại ứng viên theo điểm tổng hợp gồm 55% RRF chuẩn hóa và 45% độ phủ từ khóa trong nội dung. `--search-only` dừng sau truy hồi và in tối đa sáu ứng viên đầu.

### 3. Chọn và đóng gói bằng chứng

`selectContext()` nhận danh sách chunk đã xếp hạng và tạo payload JSON để gửi model. Với chế độ Hybrid mặc định, cần có ít nhất một ứng viên đạt cosine similarity từ 0,30 để mở bước chọn context. Giá trị này áp dụng cho tập ứng viên của câu hỏi.

- CLI dùng tối đa 12 chunk và 4.096 token cho payload. Kích thước khả dụng còn phụ thuộc cửa sổ model và phần dành cho system prompt, giao thức chat và đầu ra. Bộ đếm token đọc tokenizer của model Qwen trên Ollama.
- Khi câu hỏi xác định duy nhất một bài qua DOI, tiêu đề hoặc cặp tên khoa học trong tiêu đề, `targetStudy` giới hạn context vào bài đó và ưu tiên abstract. Câu hỏi có tín hiệu so sánh nhiều bài tiếp tục dùng tập ứng viên chung.
- Mỗi chunk được gắn ID nguồn như `S2`, mỗi đoạn trong chunk có ID như `S2.4`. Văn xuôi được tách theo câu, bảng Markdown được giữ theo khối. Chế độ đếm token loại đoạn trùng nguyên văn trong cùng tài liệu sau khi chuẩn hóa khoảng trắng.

### 4. Sinh câu trả lời

CLI gọi `generateAnswers()`, chuẩn bị context một lần và gửi cùng payload cho ba backend song song. Khi gọi `generateAnswer()` trực tiếp, caller có thể chọn một backend từ xa hoặc dùng Ollama mặc định.

| Backend | Model | Vai trò |
| --- | --- | --- |
| Ollama | `qwen3:4b` mặc định, đổi qua `OLLAMA_CHAT_MODEL` | Sinh từ khóa và sinh câu trả lời cục bộ |
| OpenRouter | `nvidia/nemotron-3-ultra-550b-a55b:free` | Sinh câu trả lời qua tool call với schema JSON |
| Puter | Đọc `PUTER_MODEL`, cấu hình trong các lượt benchmark dùng `infron:deepseek/deepseek-v4.1-flash-1017:free` | Sinh câu trả lời theo schema JSON qua Puter SDK |
| Ollama embedding | `qwen3-embedding:0.6b` | Biểu diễn câu hỏi thành vector cho truy hồi |

Prompt yêu cầu trả lời theo ngôn ngữ câu hỏi, tách từng ý, giữ đơn vị và độ chính xác của nguồn. Model trả văn bản cho từng finding cùng ID các đoạn hỗ trợ. Pipeline tra các ID để đính đoạn trích nguyên văn và metadata nguồn.

### 5. Hậu kiểm và trả kết quả

1. Pipeline đọc JSON, kiểm tra hình dạng phản hồi và đối chiếu từng ID trích dẫn với context của lượt chạy. Finding có cấu trúc hoặc ID sai bị loại riêng.
2. Cấu hình mặc định kiểm tra số và đơn vị trong các đoạn được dẫn, đồng thời loại finding trộn trích dẫn từ nhiều nghiên cứu. Các nghiên cứu khác nhau có thể xuất hiện trong các finding riêng.
3. Khi câu hỏi yêu cầu số hộ chiếu, hậu kiểm loại finding đề cập hộ chiếu nếu mọi đoạn được dẫn đều thiếu cụm từ chỉ hộ chiếu. Q34 kiểm tra lỗi dùng mã mẫu vật thay cho số hộ chiếu.
4. Khi phản hồi còn finding và khai báo `unanswered`, pipeline gọi cùng backend thêm một lượt để lọc các finding không trực tiếp cung cấp dữ kiện được hỏi. Finding hợp lệ và nhãn phần thiếu được giữ lại.

`answered` nghĩa là còn ít nhất một finding hợp lệ, có thể kèm `unanswered`. `insufficient_evidence` là trạng thái khi context hoặc finding hợp lệ đã hết. Với CLI nhiều model, lỗi gọi API hoặc phản hồi sai định dạng được báo riêng theo model dưới trạng thái `error`. Những phép kiểm theo quy tắc chỉ bao phủ các điều kiện được cài đặt. Bước đánh giá ngữ nghĩa bổ sung hiện áp dụng cho phản hồi khai báo `unanswered`.

## Nhiệm vụ từng tệp

### Mã chạy chính

| Tệp | Nhiệm vụ |
| --- | --- |
| [src/cli/rag-cli.ts](../src/cli/rag-cli.ts) | Điểm vào CLI và phiên chat. Thiết lập PostgreSQL và provider, gọi truy hồi và Generation, in JSON hoặc câu trả lời có nguồn, ghi trace khi bật debug. |
| [src/server/rag/rag-service.ts](../src/server/rag/rag-service.ts) | Tạo service dùng chung cho CLI và API `/api/chat`: mở kết nối PostgreSQL, cấu hình provider và chọn chế độ generation. |
| [src/server/rag/rag.ts](../src/server/rag/rag.ts) | Điều phối lõi. Định nghĩa kiểu dữ liệu, thực thi truy vấn SQL Hybrid, chọn context, tạo schema phản hồi, gọi model và hậu kiểm finding. |
| [src/server/rag/rag-retrieval.ts](../src/server/rag/rag-retrieval.ts) | Định nghĩa chính sách lấy ứng viên, hằng số RRF và cách xếp lại theo từ khóa hoặc tiêu đề. Chứa prompt từ khóa tùy biến dùng khi caller truyền vào. |
| [src/server/rag/rag-prompt.ts](../src/server/rag/rag-prompt.ts) | Chứa prompt tạo từ khóa mặc định, chỉ dẫn embedding truy vấn, quy tắc ngôn ngữ và prompt Generation mặc định. |
| [src/server/rag/rag-generation.ts](../src/server/rag/rag-generation.ts) | Định nghĩa các profile Generation và hàm phát hiện số hoặc đơn vị thiếu căn cứ trong đoạn trích. |
| [src/server/rag/qwen-context.ts](../src/server/rag/qwen-context.ts) | Đọc tokenizer và cửa sổ context qua Ollama, đếm token JSON theo tokenizer Qwen và lưu bộ đếm theo host/model. |
| [src/server/rag/remote-generation.ts](../src/server/rag/remote-generation.ts) | Adapter OpenRouter và Puter. Chuẩn hóa lời gọi JSON, phản hồi, thống kê token và lỗi về giao diện `GenerationBackend`. |
| [src/server/rag/schema.ts](../src/server/rag/schema.ts) | Mô tả bảng, khóa, ràng buộc và chỉ mục bằng Drizzle. Khai báo model, digest và kích thước embedding mà truy vấn vector sử dụng. |
| [src/server/rag/environment.ts](../src/server/rag/environment.ts) | Đọc `.env` ở gốc repo và ưu tiên biến đã có trong môi trường tiến trình. |

### Cấu hình, dữ liệu và công cụ

Ba bảng chính liên kết theo chuỗi `documents → chunks → embeddings`. `documents` lưu DOI, tiêu đề và đường dẫn nguồn. `chunks` lưu nội dung, vị trí trang và cột `search_vector` có chỉ mục GIN cho Full-text Search. `embeddings` lưu vector, tên model và phiên bản, với partial HNSW phục vụ truy vấn cosine cho cặp model/digest Qwen đã khai báo.

| Tệp | Nhiệm vụ |
| --- | --- |
| [drizzle.config.ts](../drizzle.config.ts) | Chỉ cho Drizzle Kit vị trí schema, thư mục migration và biến kết nối PostgreSQL. |
| [drizzle/0000_tricky_starbolt.sql](../drizzle/0000_tricky_starbolt.sql) | Bật extension `vector`, tạo bảng, khóa ngoại, ràng buộc và chỉ mục. |
| [drizzle/meta/_journal.json](../drizzle/meta/_journal.json) | Ghi danh sách và thứ tự migration để Drizzle Kit quản lý lịch sử. |
| [drizzle/meta/0000_snapshot.json](../drizzle/meta/0000_snapshot.json) | Lưu ảnh chụp schema mà Drizzle Kit dùng khi sinh migration tiếp theo. |
| [scripts/check_model.py](../scripts/check_model.py) | Hỏi Ollama để kiểm tra digest và số chiều thực tế của model embedding trước khi nạp hoặc truy vấn dữ liệu. |
| [package.json](../package.json) | Khai báo dependency của package và lệnh CLI, TypeScript, Drizzle. |
| [package-lock.json](../package-lock.json) | Khóa phiên bản dependency để `npm ci` cài theo phiên bản đã ghi. |
| [tsconfig.json](../tsconfig.json) | Bật kiểm tra TypeScript cho mã nguồn và cấu hình Drizzle. |
| [README.md](../README.md) | Hướng dẫn khởi động, migration, kết nối và chi tiết schema. |

### Benchmark final

[Bộ benchmark final](../../outputs/rag-final-three-models-20261216/report.md) ghi 50 câu và 150 phản hồi thật của Ollama, OpenRouter và Puter. Runner đọc bộ câu hỏi, nhãn và checkpoint trong chính thư mục final. Manifest kiểm tra hash bộ câu hỏi, cấu hình và mã nguồn trước khi tiếp tục một lượt chạy.

[validate.py](../../outputs/rag-final-three-models-20261216/validate.py) kiểm tra đủ phản hồi, cùng context giữa ba provider, trích dẫn khớp nguồn và Q34 được từ chối đúng. [report.py](../../outputs/rag-final-three-models-20261216/report.py) tạo lại báo cáo từ kết quả và điểm chấm đã lưu.

## Chạy và đọc trace

Chạy các lệnh sau từ thư mục gốc repository.

```sh
npm --prefix rag run rag
npm --prefix rag run rag -- --search-only "What did Bacillus probiotics change in whiteleg shrimp culture?"
npm --prefix rag run rag -- --debug "Bacillus ảnh hưởng thế nào đến chất lượng nước nuôi tôm thẻ chân trắng?"
npm --prefix rag run typecheck
python -B outputs/rag-final-three-models-20261216/validate.py
```

CLI đọc `DATABASE_URL`, `OLLAMA_HOST` và `OLLAMA_CHAT_MODEL`. OpenRouter lấy `OPENROUTER_API_KEY`, còn Puter lấy `PUTER_AUTH_TOKEN` và `PUTER_MODEL`. Xem [hướng dẫn khởi động và migration](../README.md#khởi-động-và-migration) để chuẩn bị DB và model embedding.

`--debug` lưu `debug/<uuid>/trace.json`. Dùng `queryPlan`, `lexical`, `vector` và `fused` để xem cách tìm chunk. Dùng `contextBudget` và `contextSkipped` để xác định vì sao một chunk được giữ hoặc bị bỏ. Dùng `generation` và trường `validation` trong từng mục để xem nguồn được dẫn, finding bị loại, thời lượng Generation và lỗi của từng model. Trường `timings` ghi thời lượng các công đoạn chính.
