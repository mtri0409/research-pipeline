# Phase 1 · Hybrid RAG baseline v1

## Phạm vi và phương pháp

Bộ câu hỏi gồm 40 câu trên 11 DOI, với 22 câu tiếng Việt, 18 câu tiếng Anh và ba cặp hỏi tương đương. Phân bổ gồm 8 câu thông tin, 8 câu định lượng, 6 câu phương pháp, 6 câu kết quả thực nghiệm, 8 câu tổng hợp và 4 câu thiếu bằng chứng. Có 36 câu được đối chiếu với trang PDF và chunk PostgreSQL. Bốn câu âm được rà soát theo phạm vi corpus hoặc theo bài có chủ đề tương ứng. Cả 11 PDF dùng để gán nhãn nằm trong `outputs/exports/processed_pdfs` và có SHA-256 khớp với tài liệu đã nạp.

Corpus gồm 34 bài, 1.473 chunks và 1.473 embeddings sau lần lọc References. Cấu hình đóng băng ghi commit Git, trạng thái worktree, SHA-256 của code, fingerprint corpus, schema index, model digest và prompt. Query Processing và Generation dùng cùng `qwen3:4b`. Query embedding dùng `qwen3-embedding:0.6b` 1.024 chiều. Vector lấy 12 ứng viên, keyword lấy 30, RRF dùng hằng số 60. Nhánh vector lọc model và digest. Pipeline hiện dùng chung corpus đã lọc References cho cả hai nhánh và không lọc theo DOI hay tài liệu ở thời điểm truy vấn.

Baseline đánh giá ba danh sách từ cùng một truy vấn hybrid. Vector và keyword được lấy theo thứ hạng của nhánh tương ứng. Cách này tái sử dụng query embedding và từ khóa đúng như CLI đang dùng. Tại mỗi K, Precision dùng K làm mẫu số, Recall dùng số chunk gold đã gán nhãn, còn MRR dùng toàn bộ danh sách trả về. Chỉ 36 câu có đáp án tham gia các số đo retrieval. Các chunk ngoài tập gold có thể vẫn chứa bằng chứng hợp lệ.

Context Selection áp dụng đúng giới hạn hiện hành là tối đa sáu chunk và 6.500 byte cho JSON gửi vào phần user prompt. `sourceTokenCount` cộng token count đã lưu của các chunk được chọn. Số này là đại diện cho kích thước văn bản nguồn, còn `inputTokens` của Ollama gồm toàn bộ prompt generation. Context precision bỏ qua câu không có context hoặc không có nhãn. Context recall tính 0 khi câu có gold mà context rỗng.

Vector, keyword và RRF được đo thêm bằng `EXPLAIN ANALYZE` của cùng câu SQL. Hai nhánh dùng thời gian của CTE tương ứng. Thời gian RRF chỉ ước tính phần aggregate bằng cách trừ thời gian của nút con. Retrieval SQL là thời gian thực thi truy vấn lấy kết quả tại client. Tổng latency cộng các bước pipeline, loại thời gian chạy probe và khởi tạo chương trình. Cold/warm dựa trên việc model có hiện diện trong `/api/ps` trước request. Độ trễ Ollama nạp model quy đổi từ nanô giây sang mili giây. [PostgreSQL EXPLAIN](https://www.postgresql.org/docs/16/using-explain.html) · [Ollama model residency](https://docs.ollama.com/api/ps) · [Ollama Chat metrics](https://docs.ollama.com/api/chat)

## Retrieval

Mỗi ô tại K lần lượt là Hit / Recall / Precision.

| Phương pháp | K=1 | K=3 | K=5 | K=10 | MRR |
| --- | --- | --- | --- | --- | ---: |
| Vector | 22,2 / 16,2 / 22,2% | 50,0 / 42,1 / 18,5% | 55,6 / 47,7 / 12,2% | **91,7 / 85,2 / 10,8%** | 0,388 |
| Keyword | 13,9 / 11,1 / 13,9% | 30,6 / 29,2 / 11,1% | 38,9 / 36,1 / 8,3% | 55,6 / 50,0 / 6,1% | 0,258 |
| Hybrid | **27,8 / 21,8 / 27,8%** | **52,8 / 46,3 / 20,4%** | **69,4 / 61,6 / 16,1%** | 83,3 / 78,2 / 10,0% | **0,444** |

Hybrid đứng đầu tại K=1, 3 và 5. Vector giữ được nhiều evidence hơn ở K=10. Trong ba cặp Việt–Anh, hybrid xếp Abstract Bacillus hạng 1 ở cả hai ngôn ngữ, bỏ sót chunk gold về hang đá vôi ở cả hai câu, và xếp Abstract ShrimpDiseaseBD hạng 17 với câu tiếng Việt so với hạng 3 với câu tiếng Anh. MRR hybrid là 0,480 với 19 câu có đáp án tiếng Việt và 0,404 với 17 câu có đáp án tiếng Anh. So sánh này chịu ảnh hưởng bởi độ khó khác nhau giữa hai nhóm.

`Q021` có phản hồi từ khóa không hợp lệ, còn `Q038` có từ khóa thêm hoặc đổi số gốc. Cả hai dùng fallback. Chưa xác định fallback có làm giảm chất lượng ở từng câu hay không.

## Context Selection

- Retrieval đưa ít nhất một chunk gold vào tập ứng viên ở 33/36 câu. Context giữ được ít nhất một chunk gold ở 18/36 câu và giữ đủ các nhóm evidence ở 12/36 câu.
- Context precision trung bình **15,0%**, recall **40,7%** trên nhãn đã gán. Có 21 lượt loại chunk gold vì giới hạn byte và một lượt vì giới hạn số chunk.
- Trung bình **3,98 chunk** và **994,8 token nguồn** mỗi câu. P50 là 4 chunk và 1.018 token nguồn, P95 là 6 chunk và 1.170 token nguồn. Payload context trung bình 6.233 byte.

Ở `Q003`, Bảng 1 đứng hạng 5 ở hybrid nhưng bị loại vì ngân sách byte. Đây là trường hợp evidence đã được tìm thấy và bị mất khi chọn context.

## Generation

Đã đối chiếu thủ công 40 câu trả lời với bộ đáp án, context và đoạn trích thực tế. Correctness chấp nhận câu trả lời đúng nhưng chưa đủ ý. Completeness tính tỷ lệ ý đúng theo từng câu có đáp án, rồi lấy trung bình. Numerical accuracy yêu cầu các giá trị và đơn vị cần trả lời đều đúng ở nhóm 14 câu có ý định lượng. Faithfulness và citation accuracy tính theo từng finding. Citation accuracy yêu cầu các đoạn trích đã chọn hỗ trợ phần nội dung được nêu.

| Tiêu chí | Kết quả |
| --- | ---: |
| Correctness | 62,5% (25/40 câu) |
| Completeness | 59,3% (36 câu có đáp án) |
| Faithfulness | 71,2% (37/52 findings) |
| Citation accuracy | 69,2% (36/52 findings) |
| Numerical accuracy | 50,0% (7/14 câu) |
| Abstention đúng | 50,0% (2/4 câu thiếu evidence) |
| JSON validity | 100% (40/40 câu) |

Ollama báo trung bình 2.006 token vào và 92 token ra trên 40 lượt generation. P50/P95 tương ứng là 1.992/2.316 token vào và 80/162 token ra.

## Latency

| Bước | n | Mean (ms) | P50 (ms) | P95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Query Processing | 40 | 2.303,26 | 2.255,41 | 2.943,15 |
| Query Embedding | 40 | 85,89 | 85,69 | 100,90 |
| Vector CTE | 40 | 0,70 | 0,71 | 0,96 |
| Keyword CTE | 40 | 3,15 | 1,01 | 9,06 |
| RRF aggregate | 40 | 0,03 | 0,03 | 0,05 |
| Retrieval SQL | 40 | 19,11 | 16,14 | 45,60 |
| Context Selection | 40 | 2,34 | 1,88 | 4,07 |
| Generation | 40 | 8.942,41 | 7.973,29 | 14.364,30 |
| Tổng | 40 | 11.353,01 | 10.299,52 | 16.601,99 |

Các model đã có trong bộ nhớ trước cả 40 lượt chính thức. Thời gian nạp model trung bình theo Ollama là 8,18 ms ở Query Processing, 6,66 ms ở Embedding và 9,73 ms ở Generation. Pilot có một mẫu cold cho Query Processing, 11,94 giây với 9,45 giây load, và một mẫu cold cho Embedding, 2,59 giây với 2,39 giây load. Generation dùng cùng model chat với Query Processing nên cả pilot lẫn lượt chính thức chưa quan sát được mẫu cold generation.

## Lỗi đã xác minh và thứ tự ưu tiên

Có 23 câu có lỗi hoặc thiếu ý theo chấm từng lượt. Một câu có thể có nhiều nguyên nhân. Đã gắn 17 lỗi generation, 12 lỗi citation, 11 lỗi context selection, 3 trường hợp hallucination, 2 retrieval miss và 2 lỗi ranking. Dataset này chưa xác nhận lỗi mất dữ liệu hoặc chunking. Hai fallback từ khóa đã được ghi lại ở retrieval, nhưng chưa xác định chúng gây lỗi câu trả lời.

| Câu | Phát hiện |
| --- | --- |
| Q003 | Bảng hạng 5 bị loại. Model nêu DO 5,2 và 6,8 mg/L. Giá trị trong bảng là 7,75 và 8,10 mg/L. |
| Q016 | Context có khoảng 7–13% khối lượng khô. Model trả một so sánh nhóm khác và lược điều kiện giới tính. |
| Q020 | Retrieval trả được địa điểm nhưng bỏ sót Methods có thông tin dùng lưới lồng. |
| Q026 | Context có chú thích xác định đối chứng dùng thức ăn viên. Model chỉ trả tên nhóm đối chứng. |
| Q031 | Hai chunk gold bị loại. Model dùng 50–60% từ phần tổng quan làm kết quả protein của thí nghiệm, trong khi kết quả là 27–37%. |
| Q032 | Model lấy tỷ lệ thay nước từ một nghiên cứu Bacillus khác. Giá trị TAN của T3 từ bài được hỏi vẫn đúng. |
| Q036–Q037 | Một phần evidence của câu hỏi tổng hợp nằm ngoài top 10 và bị loại vì giới hạn byte. Hai câu xuất hiện chi tiết sai hoặc thiếu căn cứ. |
| Q038–Q039 | Một câu gán xu hướng chung cho liều chưa thử. Câu kia nói thiếu giá máy ảnh nhưng vẫn trả trạng thái answered và dẫn nguồn không liên quan. |

1. Ưu tiên Context Selection. Có 21 lượt bỏ chunk gold vì giới hạn byte, gồm cả bảng đúng ở hạng 5. Lấy hai câu định lượng Q003 và Q017 để tách ảnh hưởng của ngân sách khỏi khả năng sinh câu trả lời.
2. Đánh giá kiểm soát số liệu, nguồn và abstention ở generation. Q016 cho thấy tăng context riêng lẻ chưa xử lý được lỗi, vì evidence đúng đã có sẵn.
3. Sau đó kiểm tra ranking trên câu hỏi tổng hợp và cặp Việt–Anh. Hybrid xếp hạng cao tốt hơn ở K nhỏ, trong khi vector có Recall@10 cao hơn.
