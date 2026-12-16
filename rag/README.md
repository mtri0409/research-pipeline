# Pipeline RAG

Chạy các lệnh từ thư mục gốc repository. Cần Docker Compose, Node.js 22 và Python 3.10 trở lên.

[Báo cáo kỹ thuật pipeline RAG](docs/bao-cao-pipeline.md) mô tả luồng xử lý câu hỏi và nhiệm vụ từng tệp.

- `src/server/rag/` chứa Hybrid Search, Context Selection, Generation, validator và schema PostgreSQL.
- `src/cli/` chứa CLI và phiên chat terminal.
- `src/routes/`, `src/components/` và `src/shared/` chứa giao diện TanStack Start và kiểu dữ liệu dùng chung.
- `docs/` chứa báo cáo kỹ thuật pipeline.
- `drizzle/` chứa migration và metadata của Drizzle.
- `scripts/` chứa công cụ kiểm tra model embedding.

Chạy CLI và xác minh bộ benchmark final 50 câu từ thư mục gốc.

```sh
npm --prefix rag run rag
python -B outputs/rag-final-three-models-20261216/validate.py
```

[Báo cáo benchmark final](../outputs/rag-final-three-models-20261216/report.md) đi cùng dữ liệu gốc và công cụ kiểm tra.

## Giao diện web

TanStack Start, React, Tailwind CSS, shadcn/ui và AI Elements nằm trong `src/routes` và `src/components`. CLI và API `/api/chat` dùng chung `src/server/rag/rag-service.ts`, không gọi subprocess.

```sh
docker compose up -d --wait
npm --prefix rag run dev
```

Mở `http://127.0.0.1:3000`. Trang `/chat` gọi pipeline RAG thật và chỉ dùng Puter · DeepSeek cho bước generation. `/benchmark` là giao diện so sánh ba provider Ollama, OpenRouter và Puter nhưng chưa kết nối backend benchmark. `/knowledge` hiện chỉ là giao diện chọn PDF và chưa tải lên hay xử lý tài liệu. Chạy `npm --prefix rag run typecheck` và `npm --prefix rag run build` để kiểm tra.

## Khởi động và migration

1. Sao chép `.env.example` thành `.env`. Điền `POSTGRES_PASSWORD` bằng mật khẩu riêng và đặt `DATABASE_URL` theo dạng `postgresql://<user>:<password>@127.0.0.1:<port>/<db>` với cùng thông tin. Mã hóa percent-encoding cho ký tự đặc biệt trong các thành phần của URL.
2. Nếu dùng Ollama trên máy khác, đặt `OLLAMA_HOST` trong môi trường của lệnh kiểm tra. Lệnh kiểm tra in digest đầy đủ và số chiều trực tiếp từ model đã cài.

```sh
ollama pull qwen3-embedding:0.6b
python rag/scripts/check_model.py --expect 1024
docker compose up -d --wait
npm --prefix rag ci
npm --prefix rag run db:migrate
docker compose stop
```

PostgreSQL lắng nghe cổng công bố trên loopback máy chủ. Container cùng mạng Compose có thể kết nối qua `postgres:5432`. `docker compose down` gỡ container và mạng, giữ volume `rag_postgres`. Compose không nạp `DATABASE_URL` vào shell. Export biến này khi chạy Python hoặc ứng dụng TypeScript. Drizzle Kit tự đọc `.env` ở gốc, ưu tiên biến đã export.

`src/server/rag/schema.ts` định nghĩa bảng, cột, constraint và index. Để thay đổi schema, sửa file này, chạy `npm --prefix rag run db:generate -- --name <ten>`, xem SQL sinh ra và lưu migration cùng thư mục `drizzle/meta` vào Git. Migration SQL tùy chỉnh quản lý extension và trigger. Drizzle Kit ghi lịch sử migration trong schema `drizzle`.

## Schema

```mermaid
erDiagram
    documents ||--o{ chunks : contains
    chunks ||--o{ embeddings : has
    documents {
        uuid id PK
        text doi UK
        text title
        text source_path
        text file_hash UK
        jsonb metadata
        timestamptz created_at
        timestamptz updated_at
    }
    chunks {
        uuid id PK
        uuid document_id FK
        integer chunk_index
        text content
        text section
        integer page_start
        integer page_end
        integer token_count
        jsonb metadata
        tsvector search_vector
        timestamptz created_at
        timestamptz updated_at
    }
    embeddings {
        uuid id PK
        uuid chunk_id FK
        vector embedding "1024 Qwen, 768 legacy"
        text model
        text model_version
        timestamptz created_at
    }
```

| Bảng | Ràng buộc và mặc định |
| --- | --- |
| `documents` | PK UUID tự sinh. `doi` UNIQUE, cho phép NULL. `file_hash` UNIQUE NOT NULL. `title` và `source_path` NOT NULL. |
| `chunks` | PK UUID tự sinh. `document_id` NOT NULL, FK ON DELETE CASCADE. UNIQUE `(document_id, chunk_index)`. `chunk_index` và `content` NOT NULL. `chunk_index` và `token_count` ≥ 0. Số trang bắt đầu từ 1. Nếu có cả hai mốc, `page_start` ≤ `page_end`. `search_vector` sinh và lưu từ `content` với cấu hình `english`. |
| `embeddings` | PK UUID tự sinh. `chunk_id` NOT NULL, FK ON DELETE CASCADE. UNIQUE `(chunk_id, model, model_version)`. CHECK yêu cầu 1024 chiều cho `qwen3-embedding:0.6b` và 768 chiều cho các model theo schema cũ. `embedding`, `model` và `model_version` đều NOT NULL. |

Hai bảng đầu có metadata mặc định `{}`. Các timestamp mặc định `now()`. PostgreSQL cập nhật `updated_at` khi UPDATE và xóa embedding liên quan khi `chunks.content` đổi. Đường dẫn, DOI, tiêu đề, section và phạm vi trang cung cấp thông tin nguồn cho citation.

## Index và truy vấn

| Index | Mục đích |
| --- | --- |
| B-tree từ PK và UNIQUE | Lookup theo UUID, DOI và file hash. Prefix `document_id` và `chunk_id` hỗ trợ JOIN và kiểm tra FK khi xóa. |
| B-tree `chunks_section_idx` | Lọc theo section. |
| B-tree `embeddings_model_version_idx` | Lọc theo model hoặc theo cặp model và phiên bản. |
| GIN `chunks_search_vector_idx` | Full-text search với `search_vector @@ plainto_tsquery('english', $1)`. |
| HNSW `embeddings_qwen_cosine_idx` | Tìm kiếm gần đúng theo cosine qua `vector_cosine_ops` với tham số HNSW mặc định, giới hạn trong một cặp model/digest. |

Lưu tên model và digest đầy đủ từ `check_model.py` vào `model` và `model_version`. Giữ lại artifact hoặc bản model tương ứng với digest nếu cần tái tạo vector. HNSW chỉ chứa vector thuộc digest đã đo. Với vector truy vấn được tạo từ đúng model và digest trong predicate của index, dùng câu SQL dưới đây. Predicate tĩnh giúp PostgreSQL dùng được partial index ngay cả với generic plan.

```sql
SELECT chunk_id, embedding::vector(1024) <=> $1::vector(1024) AS distance
FROM embeddings
WHERE model = 'qwen3-embedding:0.6b'
  AND model_version = 'ac6da0dfba84a81fdbfbaf330198c33cd77c4cdfc53e8bc50eb581914a15621d'
ORDER BY embedding::vector(1024) <=> $1::vector(1024)
LIMIT $2;
```

Migration `0003_use_qwen_embedding` giữ nguyên vector 768 chiều đã lưu và thay HNSW cũ bằng partial HNSW cho Qwen. Tạo embedding Qwen 1024 chiều mới từ nội dung chunk để dùng truy vấn Qwen. Với vector cũ hoặc cặp model/digest chưa được index, dùng exact search cho đến khi có migration tạo partial HNSW riêng cho cặp đó. Để chạy exact search, dùng CTE `AS MATERIALIZED` lấy tất cả vector của cặp model/digest, rồi sắp xếp kết quả CTE theo `<=>` và áp dụng LIMIT ở truy vấn ngoài. PostgreSQL có thể chọn quét tuần tự hoặc B-tree và sort cho tập nhỏ.

## Kết nối

Python dùng Psycopg 3 (`python -m pip install 'psycopg[binary]'`). Dùng tham số khi ghi SQL. Nếu cần truyền vector trực tiếp, dùng thêm adapter `pgvector` và gọi `pgvector.psycopg.register_vector(conn)` sau khi chạy migration.

```python
import os
import psycopg

with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
    assert conn.execute("SELECT 1").fetchone() == (1,)
```

Psycopg commit khi thoát context thành công và rollback khi có ngoại lệ. Khi ghi embedding đã tính trước, khóa dòng chunk bằng `SELECT ... FOR UPDATE` và xác nhận nội dung vẫn khớp với nội dung dùng để tính vector trước khi ghi trong cùng transaction.

TypeScript dùng `postgres` và `drizzle-orm` trong mã phía server của TanStack Start. Có thể dùng các export bảng từ `rag/src/server/rag/schema.ts`.

```ts
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const client = postgres(url);
try {
  const db = drizzle(client);
  console.log(await db.execute(sql`SELECT 1`));
} finally {
  await client.end();
}
```

## Kết quả kiểm tra

Trong lần xác minh cấu hình Nomic ban đầu, PostgreSQL từ image `pgvector/pgvector:0.8.1-pg16` đạt trạng thái healthy trên project Compose cô lập. Ollama trả 768 chiều từ `/api/embed`, với digest của Nomic trong migration `0001_rag_schema`. Drizzle Kit kiểm tra migration thành công và chạy được hai lần liên tiếp. Psycopg 3 và TypeScript/Drizzle kết nối được cùng database. Sau khi tạo lại container, volume giữ đủ ba bản ghi trong lịch sử migration. Cả ba bảng nghiệp vụ đều rỗng sau rollback, và volume thử nghiệm đã được dọn.

| Truy vấn giả lập | Kết quả từ `EXPLAIN ANALYZE` |
| --- | --- |
| Full-text, planner mặc định | `Seq Scan on chunks`, 1 dòng |
| Full-text, kiểm tra index trong transaction thử nghiệm | `Bitmap Index Scan on chunks_search_vector_idx`, 1 dòng sau bước kiểm tra của heap scan |
| Cosine, digest có HNSW, planner mặc định | `Index Scan using embeddings_cosine_idx`, 1 dòng, khoảng cách 0 |
| Cosine, phiên bản giả lập khác | `Index Scan using embeddings_model_version_idx` và sort theo cosine, cùng kết quả với exact baseline |

Catalog xác nhận 11 index hợp lệ và sẵn sàng, bao gồm HNSW dùng `vector_cosine_ops`. Các kiểm tra UNIQUE, FK, CHECK, cascade, `updated_at`, generated full-text vector và vô hiệu hóa embedding cũ đều đạt.

Với migration Qwen, Ollama trả 1024 chiều từ `/api/embed`. Trên database cô lập, cả bốn migration và smoke test đều chạy thành công. Vector Nomic giả lập 768 chiều và liên kết chunk được giữ nguyên sau nâng cấp. CHECK từ chối vector 768 chiều mang tên Qwen. Truy vấn Qwen trả khoảng cách cosine 0. Planner mặc định chọn quét tuần tự và sort trên hai dòng. Kiểm tra trong transaction xác nhận `Index Scan using embeddings_qwen_cosine_idx` khi tắt seq scan và sort cục bộ.
