# Luồng RAG hiện tại

RAG (Retrieval-Augmented Generation) tìm các đoạn liên quan trong tài liệu, đưa một phần các đoạn đó vào prompt, rồi để LLM trả lời kèm nguồn. Trong pipeline này, **`qwen3-embedding:0.6b`** vector hóa câu hỏi và đoạn tài liệu. **`qwen3:4b`** là model chat mặc định dùng để tạo từ khóa tiếng Anh. Ở bước sinh câu trả lời, CLI chạy Ollama, OpenRouter và Puter song song.

```mermaid
flowchart TD
    A["PDF đã xử lý"] --> B["Semantic chunks"]
    B --> C["Lọc mục References"]
    C --> D["PostgreSQL · nội dung, metadata và embedding"]
    Q["Câu hỏi trong RAG CLI"] --> E["Qwen3:4B tạo từ khóa tiếng Anh"]
    Q --> F["Qwen3 Embedding tạo vector từ câu hỏi gốc"]
    D --> L["Keyword Search"]
    D --> V["Vector Search"]
    E --> L
    F --> V
    L --> R["Hybrid Search · hợp nhất bằng RRF"]
    V --> R
    R --> T["Context Selection · 4.096 token / 12 chunk"]
    T --> G["Qwen3:4B · prompt, câu hỏi và đoạn trích"]
    T --> S["Nemotron 3 Ultra · OpenRouter"]
    T --> P["PUTER_MODEL · Puter"]
    G --> H["Hậu kiểm trích dẫn và số liệu"]
    S --> H
    P --> H
    H --> I["Kết quả của từng model"]
```

Khi bật `--rerank`, CLI xếp hạng lại danh sách ứng viên sau RRF và trước Context Selection.

## 1. Chuẩn bị tài liệu

Pipeline chia tài liệu thành **semantic chunk**, tức đoạn đủ ngữ cảnh để lưu và tìm độc lập. Khi nạp dữ liệu, script dựa vào mục và các đoạn gốc của tài liệu để loại phần danh mục tài liệu tham khảo được nhận diện. Nếu một chunk chứa cả nội dung nghiên cứu lẫn References, script giữ phần nội dung còn hợp lệ rồi mới embedding.

PostgreSQL lưu thông tin bài báo trong `documents`, văn bản và vị trí đoạn trong `chunks`, vector trong `embeddings`. Chunk có thể kèm tiêu đề mục và phạm vi trang để truy nguồn. Vector của Qwen có **1.024 chiều**. Model và digest của vector truy vấn được kiểm tra để khớp với embedding đã lập chỉ mục. [Script ingestion](../pipeline/ingest_semantic_chunks.py) · [Schema PostgreSQL](../../database/schema.ts)

## 2. Xử lý câu hỏi và tìm ứng viên

| Kỹ thuật | Cách hoạt động trong CLI |
| --- | --- |
| **Query rewriting** | Qwen3:4B tạo 1–6 từ khóa hoặc cụm tiếng Anh cho nhánh từ khóa. Code bổ sung lại các chuỗi chứa số, cụm số kèm đơn vị nhận diện được và chữ viết tắt từ câu gốc. Nếu đầu ra sai định dạng hoặc chứa chuỗi số không khớp, nhánh này dùng các từ từ câu hỏi gốc. Cờ `--keywords` cho phép nhập biểu thức tìm kiếm thủ công. |
| **Keyword Search** | PostgreSQL dùng Full-Text Search cấu hình `english`, chỉ mục GIN và điểm `ts_rank_cd` để lấy tối đa **30** chunk. Các cụm do model đề xuất được nối bằng `OR`. Nhánh này hữu ích khi câu hỏi có tên loài, tên bộ dữ liệu, thuật ngữ hoặc chữ viết tắt xuất hiện trong văn bản. |
| **Vector Search** | Ollama embedding **câu hỏi gốc** kèm chỉ dẫn retrieval. PostgreSQL/pgvector dùng khoảng cách cosine và chỉ mục HNSW để tìm tối đa **12** chunk gần vector truy vấn. Nhánh này có thể tìm đoạn diễn đạt cùng ý bằng từ khác. |
| **RRF** | Reciprocal Rank Fusion gộp hai danh sách theo hạng. Một chunk đứng hạng `r` trong một nhánh nhận điểm `1 / (60 + r)`. Chunk xuất hiện ở cả hai nhánh nhận tổng điểm. Hai nhánh có trọng số **1:1** và danh sách hợp nhất giữ tối đa **30** ứng viên. |
| **Reranking** | Tùy chọn `--rerank` xếp lại ứng viên theo mức độ khớp giữa nội dung chunk với từ trong câu hỏi và từ khóa tiếng Anh nếu có. Từ hiếm trong pool có trọng số cao hơn. Điểm cuối gồm **55% RRF chuẩn hóa** và **45% độ phủ thuật ngữ**. Bước này chạy trên CPU. |

Trong Phase 4, rerank tăng Context Recall từ **72,7% lên 83,8%**, còn Correctness giảm từ **75,0% xuống 72,5%** và Numerical Accuracy từ **85,7% xuống 78,6%** trên bộ 40 câu. Vì vậy rerank được bật theo nhu cầu. Prompt rewrite thử nghiệm, weighted RRF và pool mở rộng được đánh giá riêng trong Phase 4. [Code retrieval](../../database/rag.ts) · [Code rerank](../../database/rag-retrieval.ts) · [Báo cáo Phase 4](rag-phase4-retrieval.md)

## 3. Chọn context

Danh sách retrieval là các ứng viên. **Context** là phần văn bản thực sự chuyển đến LLM.

1. Với Hybrid Search, cần ít nhất một ứng viên có cosine similarity **≥ 0,30** để tiếp tục chọn context. Khi qua ngưỡng này, ứng viên chỉ có hạng keyword vẫn có thể được chọn.
2. Duyệt ứng viên theo thứ tự xếp hạng. Văn xuôi được tách thành các đoạn trích theo câu. Khối Markdown có bảng được giữ nguyên khối. Các đoạn trùng nguyên văn trong cùng tài liệu được bỏ sau khi chuẩn hóa khoảng trắng để so trùng.
3. Giới hạn **12 chunk và 4.096 token** cho JSON gửi ở vai trò user. Ngân sách này tính cả câu hỏi, chỉ dẫn và metadata đi cùng đoạn trích. Bộ đếm dành riêng chỗ cho system prompt, phần đệm chat template và tối đa **640 token đầu ra** trong cửa sổ cấu hình **8.192 token**. Chunk vượt ngân sách còn lại được bỏ qua để xét ứng viên tiếp theo.
4. Mỗi chunk có ID theo lượt, ví dụ `S1`. Các đoạn trong chunk có ID như `S1.1`, `S1.2`. Nếu context rỗng, CLI báo thiếu bằng chứng ngay.

Một chunk đã tìm thấy vẫn có thể vắng trong prompt. Ví dụ, ở Q029 của Phase 4, đoạn chứa tỷ lệ người dùng cần đứng hạng 9 nhưng vượt ngân sách token còn lại. [Code chọn context](../../database/rag.ts#L308) · [Báo cáo Phase 2](rag-phase2-context.md)

## 4. Sinh câu trả lời và kiểm tra nguồn

Khi có context, CLI gửi cùng prompt, câu hỏi và đoạn trích đến Qwen qua Ollama, `nvidia/nemotron-3-ultra-550b-a55b:free` qua OpenRouter và model đặt trong `PUTER_MODEL` qua Puter. CLI đọc `OPENROUTER_API_KEY`, `PUTER_AUTH_TOKEN` và `PUTER_MODEL` từ file `.env` ở gốc repo. Giá trị khác rỗng trong môi trường tiến trình được ưu tiên. Cài Puter SDK bằng `npm.cmd ci` ở gốc repo. Khi truyền câu hỏi qua dòng lệnh, JSON chứa mảng `answers`. Khi một model gặp lỗi, mục tương ứng ghi trạng thái `error` và CLI vẫn trả về các kết quả còn lại.

Model trả JSON có `findings` và có thể kèm một finding về điều kiện thí nghiệm. Mỗi finding trỏ đến 1–3 ID đoạn trích. Ứng dụng kiểm tra cấu trúc và ID, lấy **nguyên văn** đoạn đã đưa vào prompt, rồi ánh xạ về nguồn `[S1]`, `[S2]` để hiện DOI hoặc tiêu đề và số trang trong CLI.

Hậu kiểm quét số liệu và đơn vị nhận diện được trong các đoạn đã dẫn. Nếu một finding có số không khớp hoặc phải ghép số từ nhiều nghiên cứu mới đủ, ứng dụng loại cả finding. Nếu hết finding hợp lệ, kết quả là `insufficient_evidence`. Tính hợp lệ của ID và sự xuất hiện của con số chỉ kiểm được một phần. Chẳng hạn, ở Q032, các số có thật trong từng trích dẫn nhưng câu trả lời vẫn lấy tỷ lệ thay nước từ bài Bacillus khác. [Prompt](../../database/rag-prompt.ts) · [Hậu kiểm](../../database/rag-generation.ts) · [Báo cáo Phase 3](rag-phase3-generation.md)

## 5. Chạy và kiểm tra từng bước

Chạy từ thư mục gốc repository trong PowerShell.

```powershell
# Mở chat trong CLI
npm.cmd --prefix database run rag

# Chỉ xem sáu kết quả retrieval đầu, không chạy bước viết câu trả lời
npm.cmd --prefix database run rag -- --search-only "How did Bacillus affect water quality in whiteleg shrimp culture?"

# Chạy đầy đủ và lưu file trace
npm.cmd --prefix database run rag -- --debug "Bacillus ảnh hưởng thế nào đến chất lượng nước nuôi tôm thẻ chân trắng?"

# Mở chat với rerank
npm.cmd --prefix database run rag -- --rerank
```

`--debug` lưu `debug/<uuid>/trace.json` cho từng câu. Đọc `queryPlan`, `vector`, `lexical` và `fused` để xem truy vấn tìm được gì. Đọc `context`, `contextSkipped` và `contextBudget` để xem đoạn nào được gửi hoặc bị bỏ. Mảng `generation` ghi nguồn được dẫn, thời gian, kết quả hậu kiểm và lỗi của từng model. Nếu đoạn đúng có trong context mà câu trả lời vẫn sai hoặc lặp câu hỏi, xem lại lượt generation. Nếu đoạn đúng vắng trong context, kiểm tra retrieval và lý do loại chunk trước. [RAG CLI](../../database/rag-cli.ts)

## 6. Flow thử nghiệm BGE reranker

Runner dùng chung tối đa 30 ứng viên từ một lượt Hybrid Search. Nhánh đối chứng giữ thứ tự RRF. Nhánh BGE chấm từng cặp câu hỏi và chunk, rồi sắp xếp theo điểm BGE trước Context Selection. Hai nhánh dùng chung logic chọn context và sinh câu trả lời của RAG. Flow này có lệnh chạy riêng với [runner thử nghiệm](../../database/test-rag-reranker.ts).

```powershell
node --experimental-strip-types database/test-rag-reranker.ts --python .\.venv-reranker\Scripts\python.exe --output outputs/rag-reranker-experiment.json "Bacillus ảnh hưởng thế nào đến chất lượng nước nuôi tôm thẻ chân trắng?"
```

Lệnh cần PostgreSQL và Ollama như RAG CLI, cùng môi trường Python đã cài `FlagEmbedding` để chạy `BAAI/bge-reranker-v2-m3`. Dùng tên file mới với mỗi lượt chạy, hoặc bỏ `--output` để in JSON ra terminal. Báo cáo ghi hạng RRF và BGE, thời gian chấm, các chunk được thêm hoặc bỏ khỏi context, cùng câu trả lời có nguồn của từng nhánh.
