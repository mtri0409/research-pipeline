# Prompt triển khai P1 — nâng độ chính xác RAG 200 câu

Bạn là coding agent làm việc trong repo `D:\VNF\research-pipeline`.

## Bối cảnh

- Đọc kỹ `plan/plan-accuracy-200.md`, đặc biệt mục 3 (P1), 6 (nghiệm thu) và 7 (ghi chú triển khai).
- Working tree đang có các thay đổi P0 chưa commit (validator số lượng, query planner/fallback, clarify gate, logging). **Không revert, reset, checkout hay ghi đè các thay đổi P0.** Chỉ chỉnh sửa trong phạm vi cần thiết cho P1; nếu phải sửa code P0 để tích hợp P1 thì giữ nguyên hành vi P0.
- Không commit, không tạo nhánh mới, không sửa benchmark/gold.
- Ưu tiên độ chính xác; latency không phải tiêu chí tối ưu trong giai đoạn này. Máy chạy llama local chỉ có GPU 4GB, nên không nhồi context lớn một cách mù quáng: hãy ưu tiên nhiều pass hẹp thay vì tăng mạnh `num_ctx`/token budget.

## Mục tiêu P1

Bù các lỗ hổng retrieval và completeness — nguyên nhân chính của các lỗi gold còn lại:

- Q0012, Q0013: fact nằm ở chunk/trang lân cận.
- Q0015, Q0016: thiếu chunk của một study trong câu so sánh/tổng hợp.
- Q0017, Q0018: thiếu outcome/nhóm cụ thể trong cùng study.

Kết quả cần đạt (đo bằng benchmark 200 câu): gold DOI recall 20/20, gold page recall ≥ 18/20, Q0015–Q0018 đạt, behavior ≥ 97%, grounding giữ 100%, không làm hỏng kết quả P0.

## Ràng buộc bắt buộc

1. **Không đổi embedding model/version/digest** (`qwen3-embedding:0.6b`, digest cố định trong `rag/src/server/rag/schema.ts`). Không đổi schema DB.
2. Giữ nguyên các trường logging hiện có trong `rag/src/server/rag/chat-log.ts`: `rawModelReply`, `beforeValidation`, `validation.rejected` (và các field P0 đã thêm). Có thể thêm field optional cho trace P1 nhưng không được làm mất field cũ.
3. Pipeline phải tiếp tục chạy được với cả Ollama local và Puter/OpenRouter backend. Không hard-code hành vi chỉ cho một provider.
4. Giữ tương thích API hiện tại: `service.search(question, options?)`, `service.generate(question, search, traces?)`, route `rag/src/routes/api/chat.ts` và `rag/src/cli/rag-cli.ts`.
5. Không thực hiện các việc của P2 (không viết lại prompt generation lớn, không đổi mặc định profile generation, không mở rộng gold, không audit `validatePartialAnswer` ngoài phần cần cho completeness pass).
6. Không thêm dependency mới nếu không thực sự cần thiết. Tuân theo style TypeScript hiện có, giữ typecheck sạch.

## Việc cần triển khai

### 1. Multi-query từ `QueryPlan.understanding`

File chính: `rag/src/server/rag/rag.ts`, `rag/src/server/rag/rag-retrieval.ts`.

- Từ `queryPlan.understanding` (đã có `intent`, `entities`, `constraints`, `requirements`, `comparison.subjects`, `comparison.criteria`, `comparison.scope`), tạo danh sách subquery **deterministically**, không thêm LLM call nếu không cần:
  - Luôn có query gốc hiện tại.
  - Mỗi `requirement` (outcome/measurement) tạo một subquery gắn với subject/study liên quan nếu xác định được.
  - Với `compare`/`synthesize` hoặc câu có nhiều subject/study: tạo subquery theo từng subject và từng criterion/outcome (ví dụ cặp `subject × outcome`), giữ nguyên số, đơn vị, điều kiện, giới hạn thời gian.
  - Dùng keyword tiếng Anh từ planner cho lexical query; với câu tiếng Việt, embed **cả câu hỏi gốc tiếng Việt và biến thể keyword tiếng Anh** rồi fuse vector hits để bù lệch ngôn ngữ.
- Refactor phần truy vấn SQL trong `hybridSearch` thành helper dùng được cho nhiều subquery, nhưng giữ nguyên contract trả về của `hybridSearch` và `queryPlan` cho caller hiện tại. Đảm bảo mọi giá trị truyền vào SQL đều dùng parameter của `sql` template, không nối chuỗi.
- Hợp nhất kết quả các subquery bằng RRF/score fusion, **dedupe theo `chunkId`**, giữ metadata tốt nhất (cosine lớn nhất, rank tốt nhất), tie-break ổn định theo `chunkId`. Không để kết quả trùng lặp chiếm slot.
- Tăng candidate pool lexical/vector so với 30/12 hiện tại (ví dụ cấu hình 60/24 hoặc mức hợp lý hơn) và **đưa ra tham số cấu hình rõ ràng**, không magic number rải rác. Bật/thử `coverageRetrieval` rerank cho multi-query; giữ `originalRetrieval` làm lựa chọn cấu hình được. Nếu có thể chạy benchmark, chọn cấu hình tốt nhất theo gold; nếu không, giữ mặc định an toàn và nêu rõ chưa đo.
- Không làm hỏng chế độ `mode: "keyword" | "vector"`, `keywords` thủ công, `automatic: false`, `queryPlan` truyền sẵn và `candidatePool`/`rankingPolicy` options.

### 2. Quota theo study và chunk lân cận

File chính: `rag/src/server/rag/rag.ts` (`hybridSearch`, `selectContext`, `targetStudy`), `rag/src/server/rag/rag-retrieval.ts`.

- Xác định study key theo `doi ?? sourcePath` (hoặc document id nếu cần) và **đảm bảo quota chunk cho từng study/DOI** trong context khi câu hỏi so sánh/tổng hợp nhiều study.
  - Mỗi study liên quan nên có tối thiểu một vài chunk tốt nhất nếu có candidate, sau đó mới lấp đầy slot còn lại bằng thứ hạng toàn cục.
  - Không phá logic `targetStudy` hiện có cho câu hỏi một study; không áp quota máy móc cho câu lookup thông thường.
  - Đảm bảo token budget và `maxChunks` vẫn được tôn trọng; không vượt budget chỉ để đủ quota.
- Mở rộng chunk lân cận:
  - Với top chunk (trước hoặc sau khi chọn context), lấy thêm chunk liền trước/liền sau (`chunkIndex ± 1`) **cùng DOI/sourcePath/document** nếu nằm trong ngân sách.
  - Chỉ thêm khi thực sự giúp bù ranh giới chunk; không kéo chunk từ study khác. Dedupe với các chunk đã có và giữ thứ tự hợp lý.
  - Có thể thực hiện truy vấn neighbor theo batch thay vì N+1; tránh làm retrieval quá chậm không cần thiết.
- Sửa cosine gate trong `selectContext`:
  - Hiện tại nếu không có passage nào đạt `minCosineSimilarity = 0.30` thì toàn bộ context bị loại, kể cả lexical hit mạnh. Hãy **chỉ gate các vector-only candidate yếu**; không loại toàn bộ context khi đã có lexical hit mạnh.
  - Giữ `minCosineSimilarity` thành hằng số/option rõ ràng; không hạ gate một cách tùy tiện làm nhiễu context.

### 3. Completeness pass sau generation

File liên quan: `rag/src/server/rag/rag.ts` (`generateAnswers`, `generateAnswer`, `prepareGeneration`, `selectContext`), `rag/src/server/rag/rag-service.ts`, có thể thêm helper mới.

- Sau khi có answer, đối chiếu với `queryPlan.understanding`:
  - Các `requirements` và `comparison.subjects × criteria` là các phần cần trả lời.
  - Dùng `answer.unanswered`, finding/source citations và một kiểm tra coverage nhẹ (deterministic là chính; chỉ dùng thêm 1 LLM call JSON nhỏ nếu cần) để xác định phần nào chưa được chứng minh.
- Nếu thiếu phần và còn khả năng tìm thấy evidence:
  - Chạy retrieval hẹp riêng cho phần thiếu (tận dụng multi-query engine ở trên, ưu tiên subject/study/outcome liên quan), không retrieval lại toàn bộ dàn trải.
  - Chạy một generation pass hẹp với tập excerpt của phần thiếu (dùng cơ chế `prepareGeneration`/`GenerationOptions`/profile hiện có; không viết lại prompt generation toàn cục).
  - Merge finding/evidence/sources vào answer gốc. **Xử lý remap source/excerpt ID giữa các pass** để không trùng `S1`, `S2`; loại finding trùng; giữ grounding và chạy lại các validation hiện có (quantity validation/partial validation) trên kết quả merge.
  - Nếu phần thiếu vẫn không có evidence, giữ partial answer hợp lệ và `unanswered` như hiện tại; không bịa, không biến partial thành full giả.
- Giới hạn số pass (ví dụ tối đa 1 pass bù cho mỗi phần thiếu và có trần tổng số pass) để tránh vòng lặp; trả kết quả tốt nhất đạt được.
- `service.generate` hiện chỉ nhận `search` đã chạy; cần tổ chức orchestration để completeness pass có thể gọi thêm retrieval bằng `db`/`hybridSearch`. Có thể thêm helper/service method nhưng phải giữ các chữ ký hiện có hoạt động cho route và CLI.
- Với `generateAnswers` nhiều backend: mỗi model trả lời độc lập; chỉ chạy pass bù khi answer của model đó thiếu phần, và không làm hỏng trace/error của các model khác.
- Ghi trace P1 (ví dụ query decomposition/subquery count, quota, neighbor expansion, completeness missing parts/passes) theo cách optional, tương thích với `chat-log.ts`.

### 4. Kiểm thử và xác minh

- Thêm unit/regression test deterministic (theo pattern `rag/scripts/query-processing.test.ts` hoặc file test phù hợp) cho tối thiểu:
  - tạo subquery từ `understanding` cho compare/nhiều requirement;
  - merge RRF dedupe nhiều subquery;
  - quota study và neighbor expansion (cùng study, không vượt budget);
  - lexical hit không bị cosine gate loại oan;
  - completeness check phát hiện thiếu part và merge không trùng source ID.
  - Test không được phụ thuộc DB/Ollama thật; dùng mock/fake passage.
- Chạy tối thiểu trong `rag/`:
  - `npm run typecheck`
  - `npm run build`
  - các test liên quan đã thêm (ghi rõ lệnh chạy).
- Nếu môi trường có DB/Ollama, chạy thêm replay/eval các case Q0012, Q0013, Q0015–Q0018 và benchmark 200 câu nếu có thể; báo cáo số liệu thực đo. Không tuyên bố đạt benchmark nếu chưa chạy.
- Cuối cùng trả lời ngắn gọn: file đã sửa, hành vi chính, lệnh test + kết quả, rủi ro/điểm chưa đo.
