# Cấu trúc dự án AtlasKV

```text
AtlasKV/                      Mã AtlasKV và dữ liệu mẫu upstream
research/
  pipeline/                   Phase 1–3, xuất QKV và chạy biến thể
  runtime/                    Mã hóa QKV và chạy AtlasKV local
  docs/                       Tài liệu dự án
  raw_data/                   PDF và workbook nguồn
  outputs/
    atlaskv-docling/
    exports/processed_pdfs/
    archives/
    catalog/
    docling/                  Kết quả xử lý theo từng bài
    docling_pending/          Tài liệu đang chờ xử lý
```

Từ thư mục gốc repo trên WSL, dùng các lệnh sau với môi trường `atlaskv`:

```bash
python research/runtime/encode_atlaskv.py
python research/runtime/run_atlaskv.py check-memory
python research/runtime/run_atlaskv.py retrieve "What were the impacts of water application of Bacillus species probiotics on whiteleg shrimp?"
```

Chạy `encode_atlaskv.py` khi cần tạo lại bộ nhớ. Hai lệnh còn lại dùng các file đã có.

## Chạy pipeline AtlasKV trên Windows CMD

Mở **Command Prompt (CMD)**. Vào repo và kích hoạt môi trường một lần:

```bat
cd /d D:\VNF\research
.venv\Scripts\activate.bat
```

Nếu đầu dòng đã có `(.venv)`, bỏ qua lệnh kích hoạt. Nếu chưa có thư mục `.venv`, tạo bằng `py -m venv .venv`, kích hoạt rồi cài một lần bằng `py -m pip install -r requirements.txt`.

## Phase 1 — PDF sang structural chunks

Đặt PDF trong `raw_data`. Chạy tất cả PDF trong thư mục mặc định:

```bat
py pipeline\format-docling.py
```

Thử PDF đầu tiên:

```bat
py pipeline\format-docling.py --limit 1
```

Để chạy đúng một PDF, đặt PDF đó trong thư mục riêng, chẳng hạn `raw_data\mot_bai`. Script nhận đường dẫn thư mục:

```bat
py pipeline\format-docling.py --input "raw_data\mot_bai"
```

Script ghi `structural_chunks.json` và `metadata.json` theo từng bài trong `..\outputs\docling`.

## Phase 2 — Structural chunks sang semantic chunks

Bật Ollama local với `nomic-embed-text` và `qwen3:4b`. Chạy mọi bài đã có structural chunks trong `..\outputs\docling`:

```bat
py pipeline\semantic_chunking.py
```

Thử bài đầu tiên:

```bat
py pipeline\semantic_chunking.py --limit 1
```

Chạy đúng một bài:

```bat
py pipeline\semantic_chunking.py --input "..\outputs\docling\document_10_1007_s10499_023_01136_1_360251debb64"
```

Script ghi `semantic_chunks.json` vào thư mục bài.

## Nạp semantic chunks vào PostgreSQL

Chạy từ thư mục gốc repo với Python 3.10+, Ollama đang chạy và PostgreSQL đã được migrate bằng Drizzle. Xem [cấu hình PostgreSQL](../rag/README.md#khởi-động-và-migration).

```powershell
python -m pip install "psycopg[binary]>=3.2,<4" "python-dotenv>=1,<2"
ollama pull qwen3-embedding:0.6b
python rag/scripts/check_model.py --expect 1024
```

Script đọc `.env` ở gốc repo và ưu tiên biến đã có trong môi trường.

| Biến | Giá trị |
| --- | --- |
| `DATABASE_URL` | Bắt buộc. URL kết nối PostgreSQL dùng cho Drizzle. |
| `OLLAMA_HOST` | Mặc định `http://127.0.0.1:11434`. |
| `OLLAMA_EMBED_BATCH_SIZE` | Mặc định `8`. Dùng số nguyên dương phù hợp với máy local. |

Chạy một bài và chạy lại cùng lệnh để kiểm tra resume. Lần thứ hai phải có `embedded=0`, `embed_batches=0` và `skipped` bằng số chunks.

```powershell
python research/pipeline/ingest_semantic_chunks.py --input outputs/docling/document_10_1007_s10499_023_01136_1_360251debb64
```

Sau khi kiểm tra một bài, nạp toàn bộ tài liệu đã có semantic chunks trong `outputs/docling`.

```powershell
python research/pipeline/ingest_semantic_chunks.py
```

`--input` cũng nhận đường dẫn đến `semantic_chunks.json` hoặc thư mục chứa các thư mục bài. Pipeline dùng `qwen3-embedding:0.6b` để tạo vector 1024 chiều từ nguyên văn đoạn tài liệu, với `truncate: false`. [Ollama Embed API](https://docs.ollama.com/api/embed) · [Qwen3-Embedding](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B)

Mỗi tài liệu dùng `source_pdf` và `pdf_sha256` từ metadata cho `source_path` và `file_hash`. Chunk giữ chỉ số mảng gốc bắt đầu từ 0, kể cả khi việc lọc tạo khoảng trống. Script ghép `section_path` bằng ` > ` và dùng trang nhỏ nhất/lớn nhất làm phạm vi. Metadata chunk giữ ID, đường dẫn mục, trang, span và tham chiếu gốc.

Ingestion loại danh mục tài liệu tham khảo trước khi tạo embedding. Với bài có mục References, giữ `structural_chunks.json` cạnh `semantic_chunks.json` để script xác minh span nguồn. Chunk trộn danh mục tham khảo và nội dung bài chỉ giữ phần nội dung hợp lệ. Các chunk bị cắt có `token_count = NULL` vì số token ban đầu thuộc về văn bản trước khi lọc. Script giữ trích dẫn trong thân bài. Khi chạy lại, các dòng đã lọc cùng embedding liên quan được xóa trong transaction của bài. Embedding của các đoạn còn nguyên được dùng lại.

Script đối chiếu DOI và hash, rồi kiểm tra nội dung cùng model/digest trước khi gọi Ollama. Với cùng DOI và bản PDF khác, script cập nhật tài liệu theo artifact mới nếu hash chưa thuộc tài liệu khác. Nếu DOI và hash trỏ đến hai tài liệu khác nhau, script báo lỗi cho bài đó. Khi nội dung đổi, script xóa embedding cũ của mọi model cho chunk đó và ghi embedding mới trong cùng transaction. Các bài thành công được commit độc lập. Sau khi sửa lỗi, có thể chạy lại cùng lệnh. Mã thoát 1 báo có lỗi.

Mở PostgreSQL bằng `psql` với `DATABASE_URL` đã export, hoặc dùng `docker compose exec postgres psql -U rag -d rag` nếu dùng thông tin mẫu. Kiểm tra bài thử bằng SQL sau.

```sql
SELECT d.doi, d.title, d.source_path, d.file_hash,
       count(DISTINCT c.id) AS chunks, count(e.id) AS embeddings,
       e.model, e.model_version, min(vector_dims(e.embedding)) AS min_dims,
       max(vector_dims(e.embedding)) AS max_dims
FROM documents d
LEFT JOIN chunks c ON c.document_id = d.id
LEFT JOIN embeddings e ON e.chunk_id = c.id AND e.model = 'qwen3-embedding:0.6b'
WHERE d.doi = '10.1007/s10499-023-01136-1'
GROUP BY d.id, e.model, e.model_version;

SELECT c.chunk_index, c.section, c.page_start, c.page_end, c.token_count
FROM chunks c JOIN documents d ON d.id = c.document_id
WHERE d.doi = '10.1007/s10499-023-01136-1'
ORDER BY c.chunk_index;

BEGIN;
SET LOCAL enable_seqscan = off;
EXPLAIN (ANALYZE, COSTS OFF)
SELECT id FROM chunks WHERE search_vector @@ plainto_tsquery('english', 'whiteleg shrimp');

SELECT e.embedding::text AS sample_vector
FROM embeddings e JOIN chunks c ON c.id = e.chunk_id JOIN documents d ON d.id = c.document_id
WHERE d.doi = '10.1007/s10499-023-01136-1' AND c.chunk_index = 0
  AND e.model = 'qwen3-embedding:0.6b'
  AND e.model_version = 'ac6da0dfba84a81fdbfbaf330198c33cd77c4cdfc53e8bc50eb581914a15621d'
\gset

EXPLAIN (ANALYZE, COSTS OFF)
SELECT chunk_id, embedding::vector(1024) <=> :'sample_vector'::vector(1024) AS distance
FROM embeddings
WHERE model = 'qwen3-embedding:0.6b'
  AND model_version = 'ac6da0dfba84a81fdbfbaf330198c33cd77c4cdfc53e8bc50eb581914a15621d'
ORDER BY distance LIMIT 5;
ROLLBACK;
```

## Dịch vụ nạp tài liệu (FastAPI)

`research/pipeline/service.py` gói ba bước trên thành API nhận nhiều PDF, kiểm tra trùng và trả trạng thái từng tệp. Cài Docling vào đúng môi trường Python sẽ chạy pipeline, rồi khởi động dịch vụ:

```powershell
python -m pip install "docling==2.156.0" "docling-core==2.109.0"
python research/pipeline/service.py --port 8000
```

Kiểm tra dịch vụ:

```powershell
curl.exe http://127.0.0.1:8000/status
```

`ready: true` nghĩa là Python, các script, PostgreSQL và các model Ollama (`qwen3-embedding:0.6b`, `nomic-embed-text`, `qwen3:4b`) đều sẵn sàng. Gửi một hoặc nhiều PDF:

```powershell
curl.exe -F "files=@duong\dan\bai.pdf" -F "mode=parallel" -F "workers=2" http://127.0.0.1:8000/ingest
```

`mode` là `sequential` (mặc định, một tệp mỗi lần) hoặc `parallel` với `workers` từ 2 đến 8. API trả về job ID; theo dõi bằng `GET /jobs/{id}`. Mỗi tệp có trạng thái `queued`, `running`, `completed`, `duplicate` hoặc `failed` cùng tiến độ ba bước `docling`, `semantic`, `ingest`.

Trước khi xử lý, dịch vụ tính SHA-256 và đối chiếu tài liệu đã có embedding đầy đủ trong PostgreSQL. Tệp trùng được đánh dấu `duplicate` và bỏ qua; gửi `force=true` để chạy lại. Tệp tải lên được giữ tạm trong `research/runtime/uploads`, kết quả ghi vào `outputs/docling`.

Trang `/knowledge` của ứng dụng TanStack gọi các route `/api/knowledge` và `/api/knowledge/{jobId}`. Các route này chuyển tiếp tới `PIPELINE_API_URL` (mặc định `http://127.0.0.1:8000`). Đặt biến này trong `.env` nếu dịch vụ chạy ở địa chỉ khác, và khởi động lại Vite sau khi đổi biến.

## Hybrid Search và RAG

Chạy từ thư mục gốc repo với Node.js 22.6+, PostgreSQL đã nạp semantic chunks và Ollama có `qwen3-embedding:0.6b` cùng `qwen3:4b`. CLI đọc `DATABASE_URL` và `OLLAMA_HOST` từ môi trường hoặc `.env`. Có thể đặt `OLLAMA_CHAT_MODEL` để chọn model sinh câu trả lời. Model embedding dùng digest khai báo trong schema.

```powershell
node --experimental-strip-types rag/src/cli/rag-cli.ts
```

Gõ câu hỏi khi hiện `Bạn:` và nhấn Enter. CLI hiển thị câu trả lời cùng trích dẫn rồi chờ câu hỏi tiếp theo. Mỗi câu được truy xuất độc lập. Nhập `/exit` để thoát. Nếu cần kết quả JSON, truyền câu hỏi trực tiếp trong lệnh.

```powershell
npm.cmd --prefix rag ci
npm.cmd --prefix rag run rag -- --search-only "What did Bacillus probiotics change in water quality for whiteleg shrimp?"
npm.cmd --prefix rag run rag -- "Bacillus ảnh hưởng thế nào đến chất lượng nước nuôi tôm thẻ chân trắng?"
npm.cmd --prefix rag run rag -- --debug "Bacillus ảnh hưởng thế nào đến chất lượng nước nuôi tôm thẻ chân trắng?"
```

Model chat nhận diện ngôn ngữ và tạo các cụm từ khóa tiếng Anh cho index full-text dùng cấu hình `english`. Nhánh vector luôn embedding câu hỏi gốc, kèm chỉ dẫn truy xuất của Qwen. Nếu bước xử lý từ khóa thất bại, CLI báo trên stderr và dùng từ trong câu hỏi gốc. Có thể truyền `--keywords "whiteleg shrimp water quality"` để thử bộ từ khóa thủ công. [PostgreSQL Full Text Search](https://www.postgresql.org/docs/16/textsearch-controls.html) · [Qwen3-Embedding](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B)

`--search-only` in tối đa sáu kết quả hợp nhất và dừng trước khi sinh câu trả lời. Lệnh này vẫn xử lý từ khóa tự động. Mỗi lượt chạy với `--debug` lưu câu hỏi, từ khóa, thứ hạng từng nhánh, điểm RRF, các chunk đưa vào LLM và được trích dẫn, cùng thời gian từng bước vào `debug/<uuid>/trace.json` ở gốc repo. CLI in đường dẫn file ra stderr và kết quả JSON ra stdout.

```powershell
node --experimental-strip-types rag/src/cli/rag-cli.ts --debug "Bacillus ảnh hưởng thế nào đến chất lượng nước nuôi tôm thẻ chân trắng?"
```

PostgreSQL lấy tối đa 30 ứng viên full-text qua `search_vector` và `ts_rank_cd`, cùng 12 ứng viên vector theo cosine distance. Giới hạn 12 giúp planner chọn partial HNSW trên corpus hiện tại. Hai danh sách được gộp theo Reciprocal Rank Fusion (RRF, `k=60`). [pgvector Hybrid Search](https://github.com/pgvector/pgvector#hybrid-search)

RAG yêu cầu ít nhất một ứng viên có cosine similarity từ 0,30 trước khi gọi model chat. Đây là ngưỡng khởi đầu dựa trên các truy vấn thử của corpus hiện tại.

Prompt trong [rag-prompt.ts](../rag/src/server/rag/rag-prompt.ts) yêu cầu nêu kết quả cụ thể, số liệu, đơn vị và điều kiện thí nghiệm. LLM chọn ID đoạn trích, còn CLI lấy nguyên văn và metadata nguồn. Context dùng ngân sách token theo tokenizer của model Qwen trên Ollama, chừa dung lượng cho prompt hệ thống và câu trả lời. JSON trả `findings` cùng trích dẫn, DOI, file, trang và ID chunk. Khi evidence chưa đủ, kết quả có `status: "insufficient_evidence"`. [Ollama Structured Outputs](https://docs.ollama.com/capabilities/structured-outputs)

### Báo cáo đánh giá RAG

- [Hybrid RAG baseline](docs/rag-baseline.md)
- [Baseline v1](docs/rag-baseline-v1.md)
- [Phase 2 · Context Optimization](docs/rag-phase2-context.md)
- [Phase 3 · Generation Optimization](docs/rag-phase3-generation.md)
- [Phase 4 · Retrieval Optimization](docs/rag-phase4-retrieval.md)

## Phase 3 — Trích xuất Knowledge Graph

Cần chạy Ollama local và có model `qwen3:4b`. Chọn **một** trong các lệnh sau theo phạm vi cần chạy.

### Chạy cả thư mục mặc định

```bat
py D:\VNF\research\pipeline\knowledge_extraction.py
```

Lệnh này duyệt tất cả thư mục `document_...` trong `D:\VNF\research-pipeline\outputs\docling`. Nếu có `raw_data\papers_final.xlsx`, nó chỉ chạy các bài có DOI trong sheet `Papers`. **Không cần truyền `--input` hoặc `--papers` cho đường dẫn mặc định.** Workbook ở bước này chỉ lọc danh sách bài. Metadata để trích xuất đã nằm trong `metadata.json`.

### Chạy thử bài đầu tiên trong danh sách

```bat
py pipeline\knowledge_extraction.py --limit 1
```

### Chạy đúng một bài theo tên thư mục hoặc ID tài liệu

```bat
py pipeline\knowledge_extraction.py --input "..\outputs\docling\document_10_1007_s10499_023_01136_1_360251debb64"
```

Thay tên thư mục trong lệnh bằng tên bài cần chạy. `--input` nhận **thư mục của bài** chứa `structural_chunks.json`, `semantic_chunks.json` và `metadata.json`. Nếu đang mở một trong các file đó, dùng đường dẫn thư mục cha. Script hiện không nhận tên PDF, tên file JSON, DOI hay ID tài liệu đứng riêng làm đầu vào. Chạy theo thư mục một bài không cần workbook.

### Chạy một chunk trong bài

```bat
py pipeline\knowledge_extraction.py --input "..\outputs\docling\document_10_1007_s10499_023_01136_1_360251debb64" --chunk SEM_0012
```

Dùng ID chunk trong `semantic_chunks.json`. Khi chạy lại với cùng dữ liệu và cấu hình, Phase 3 đọc `knowledge_progress.json` để bỏ qua `ok` và `empty`, rồi thử tiếp phần còn lỗi.

Nếu cần thay kết quả cũ của một chunk đã chọn, thêm `--refresh` cùng `--chunk`. Các chunk khác vẫn dùng checkpoint hiện có.

### Chỉ định workbook lọc khác

Chỉ dùng khi muốn thay danh sách DOI mặc định cho lượt chạy nhiều bài:

```bat
py pipeline\knowledge_extraction.py --papers "raw_data\papers.xlsx"
```

## Xuất JSON AtlasKV

Sau Phase 3, chạy lệnh sau để xuất tất cả bài đã có `knowledge_graph.json` trong `..\outputs\docling`:

```bat
py pipeline\export_atlaskv.py
```

Để xuất riêng một bài, truyền đường dẫn tới file graph của bài đó:

```bat
py pipeline\export_atlaskv.py "..\outputs\docling\document_10_1007_s10499_023_01136_1_360251debb64\knowledge_graph.json"
```

Exporter ghi `atlaskv_qkv.json` và file tra nguồn `atlaskv_qkv.mapping.json` vào cùng thư mục. Dùng `atlaskv_qkv.json` ở bước embedding. Nếu chỉ muốn xuất lại từ graph hiện có, chạy riêng lệnh export.
