# Phase 4 · Retrieval Optimization

## Thiết kế

Dùng lại 40 câu của `baseline_v1` và bốn câu không có đáp án trong bộ đó. Đã đối chiếu số lượng và hash của documents, chunks, embeddings với corpus gốc. Cả Qwen3-embedding:0.6b và Qwen3:4b khớp digest. Câu hỏi gốc vẫn là input cho vector search. Context Selection giữ 4.096 token / 12 chunk. Generation dùng prompt mặc định của Phase 3 và hậu kiểm số liệu, citation, nguồn.

Mỗi câu được thu một pool tối đa 60 lexical và 36 vector theo query cũ, rồi thu lại với prompt rewrite. Các ablation lọc và xếp hạng lại pool này, giữ tối đa 30 ứng viên hợp nhất để đưa vào bước chọn context. Danh sách baseline được tái tạo đúng thứ tự cho 40/40 câu. Gold chunk chỉ được đọc để tính metric sau khi đã xếp hạng và chọn context.

## Query rewriting và ablation

Keyword plan cũ có hai lượt fallback và hai câu không có ứng viên lexical. Q010 dịch cá da trơn châu Âu thành “European smoothscale fish”, còn Q036 có cụm “number of articles” dù hỏi số ảnh. Prompt thử nghiệm yêu cầu thuật ngữ tiếng Anh ngắn, giữ nguyên tên riêng, cụm chuyên ngành, số và đơn vị, đồng thời tách các vế của câu đa nghiên cứu. Guard so số với câu gốc và thêm lại số, đơn vị, viết tắt được giữ như cũ. Q021 lấy lại được cụm “genetic markers” và “phylogenetic analysis”. Q038 vẫn fallback vì biểu diễn số không qua guard. Prompt mới có tám fallback và giảm số câu không có ứng viên lexical xuống một. Context Recall giảm nên không chọn prompt mới.

| Cấu hình độc lập | Hit@5 | Recall@10 | MRR | Context Recall | Context Precision |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline tái lập | 69,4% | 78,2% | 0,444 | 72,7% | 11,5% |
| Rewrite | 72,2% | 79,6% | 0,404 | 67,1% | 10,8% |
| RRF vector:keyword 0,5:1 | 63,9% | 72,7% | 0,400 | 68,5% | 11,4% |
| RRF vector:keyword 2:1 | 72,2% | 86,6% | 0,455 | 79,6% | 11,8% |
| RRF vector:keyword 4:1 | 72,2% | 86,6% | 0,473 | 82,4% | 12,2% |
| Pool lexical/vector 30/24 | 61,1% | 76,9% | 0,439 | 68,5% | 10,7% |
| Pool 30/36 | 61,1% | 72,7% | 0,438 | 68,5% | 10,6% |
| Pool 60/12 | 66,7% | 78,2% | 0,441 | 72,7% | 11,4% |
| Pool 60/36 | 61,1% | 75,5% | 0,437 | 68,5% | 10,6% |
| **Rerank theo độ phủ nội dung** | **77,8%** | **85,2%** | **0,554** | **83,8%** | **13,0%** |
| Rerank ưu tiên tiêu đề, mục | 80,6% | 85,2% | 0,505 | 82,4% | 12,7% |

Reranker không dùng model bổ sung. Nó chuẩn hóa Unicode, đối chiếu từ của câu hỏi và keyword tiếng Anh với nội dung ứng viên, ưu tiên từ hiếm hơn trong pool, rồi trộn điểm độ phủ 45% với RRF chuẩn hóa 55%. Cách này dùng được cả với câu tiếng Việt đã có keyword tiếng Anh và câu tiếng Anh. Đây là phép khớp từ, nên vẫn phụ thuộc chất lượng bản dịch và khả năng nhận diện từ đồng nghĩa. Reranker chạy trên CPU, trung bình 2,88 ms và P95 7,25 ms tính trên ablation. Máy thử có RTX 3050 Ti Laptop 4 GB. Bước rerank không nạp thêm model vào GPU.

Sau khi đánh giá từng thay đổi, đã thử 11 tổ hợp từ các biến thể đứng đầu mỗi nhóm. Tiêu chí chọn là trung bình của năm metric chia cho mục tiêu tương ứng, với yêu cầu Hit@5, Recall@10 và Context Recall không thấp hơn baseline. Cấu hình RRF 4:1 + rerank nội dung đạt Hit@5 83,3% và Recall@10 86,6%, nhưng MRR 0,525 và Context Precision 12,1%. Rerank nội dung một mình có điểm tổng hợp 0,908 so với 0,907 của tổ hợp, giữ nguyên RRF 1:1, Top-K 30/12 và query plan ban đầu. Chênh lệch điểm nhỏ, nên kết quả chọn phụ thuộc cách cân bằng các mục tiêu. Chỉ cấu hình này được chạy Generation.

Rerank bổ sung gold evidence vào context ở Q007, Q013, Q026, Q027 và Q037. Số gold chunk trong context không giảm ở câu nào của bộ 40. Gold chunk về mẫu `Sinodina ashima` vẫn vắng trong danh sách hợp nhất của Q004, Q005 và Q020. Ở Q029, gold đứng thứ 9 nhưng bị lọc vì ngân sách token. Gold của bài khảo sát trong Q036 và Q037 đứng thứ 15 và 21 rồi cũng vượt ngân sách còn lại. Đây là những ca mà tăng chất lượng xếp hạng chưa đủ để đưa bằng chứng vào cửa sổ context hiện hành.

## Kết quả 40 câu và cấu hình vận hành

| Metric | Trước Phase 4 | Rerank nội dung | Mục tiêu |
| --- | ---: | ---: | ---: |
| Hybrid Hit@5 | 69,4% | 77,8% | ≥ 80% |
| Hybrid Recall@10 | 78,2% | 85,2% | ≥ 90% |
| Hybrid MRR | 0,444 | 0,554 | ≥ 0,60 |
| Context Recall | 72,7% | **83,8%** | ≥ 80% |
| Context Precision | 11,5% | 13,0% | ≥ 20% |
| Correctness | 75,0% (30/40) | 72,5% (29/40) | ≥ 80% |
| Completeness | 69,4% | 74,5% | Theo dõi |
| Numerical Accuracy | 85,7% (12/14) | 78,6% (11/14) | Theo dõi |
| Citation Accuracy | 80,0% | 81,8% | Theo dõi |
| Abstention | 75,0% (3/4) | 100% (4/4) | Theo dõi |

| Latency và token | Phase 3 | Rerank nội dung |
| --- | ---: | ---: |
| Generation TB | 15,67 s | 16,20 s |
| Tổng TB | 18,11 s | 18,71 s |
| Tổng P50 | 15,83 s | 16,21 s |
| Tổng P95 | 27,32 s | 27,58 s |
| Input tokens TB | 4.291,2 | 4.305,2 |
| Output tokens TB | 98,6 | 99,5 |

Cả 40 câu có đầu ra hợp lệ, không có lỗi gọi model. Latency Phase 4 dùng thời gian query plan đã ghi từ baseline, thời gian embedding và SQL đo khi thu pool, thời gian rerank và chọn context, rồi cộng Generation/Hậu kiểm mới. Chênh lệch tổng khoảng 0,60 s gồm sự khác biệt giữa các lượt generation thực tế. Chi phí riêng của rerank được đo trực tiếp ở bảng ablation.

Chọn **rerank theo độ phủ nội dung** làm cấu hình thử nghiệm. Vì Correctness và Numerical Accuracy giảm trên bộ 40 câu, cấu hình có sẵn dưới cờ `--rerank` của RAG CLI. Query Rewrite, weighted RRF và pool mở rộng chỉ xuất hiện trong runner đánh giá.

- Q010 lấy đúng RAS và ao đất. Q030 nêu đủ thiết bị, kích thước ảnh và định dạng JPG.
- Q025 và Q036 vẫn có đầu ra lặp câu hỏi mặc dù đã có đoạn trích liên quan. Q032 còn trộn tỷ lệ thay nước từ bài Bacillus khác vào phần trả lời về TAN.
- Q037 nay có evidence cho cả phương pháp khảo sát và ảnh chụp, kể cả đoạn tương đương ngoài tập gold. Finding về bộ ảnh vẫn dùng số đếm xấp xỉ như số chính xác và chọn thiếu trích đoạn về camera. Q038 được hậu kiểm chuyển về trạng thái thiếu evidence đúng.

## Tập câu hỏi độc lập

Holdout gồm 8 câu, 4 tiếng Việt và 4 tiếng Anh. Sáu câu có đáp án dựa trên sáu DOI chưa dùng làm gold ở bộ 40. Câu hỏi, gold và checkpoint được lưu riêng. Chỉ sau khi khóa cấu hình mới chạy retrieval đối chứng và rerank trên holdout. Chỉ rerank được chạy Generation.

| Retrieval holdout | Baseline | Rerank nội dung |
| --- | ---: | ---: |
| Hit@5 | 83,3% (5/6) | 83,3% (5/6) |
| Recall@10 | 83,3% | 83,3% |
| MRR | 0,556 | 0,583 |
| Context Recall | 83,3% | 83,3% |
| Context Precision | 11,2% | 11,8% |

Rerank đổi thứ tự theo cả hai hướng. H004 đưa gold từ hạng 2 lên hạng 1, còn H003 từ hạng 1 xuống hạng 2. H006 thiếu gold trong cả hai danh sách hợp nhất. Với sáu câu có đáp án, thay đổi một lượt giữ evidence tương ứng 16,7 điểm phần trăm, nên kết quả holdout chỉ mô tả mẫu nhỏ này.

Cấu hình chọn đạt Correctness **87,5% (7/8)**, Completeness 80,6%, Numerical Accuracy **80,0% (4/5)**, Citation Accuracy 88,9% và Abstention **2/2** trên holdout. H002 nêu đúng 70 người nhưng bỏ phương pháp chọn mẫu. H006 lấy 15 ngày thích nghi đàn giống thay cho 7 ngày trước điều trị của thí nghiệm và bỏ thời gian theo dõi sau điều trị. Số liệu holdout đứng riêng và không dùng để chọn lại cấu hình.

## Kiểm tra

Đã xác thực 114 đoạn trích trên bộ 40 và 24 đoạn trên holdout. Mỗi đoạn thuộc đúng source ID và khớp nguyên văn context. Mọi lượt gọi model có số token đo được đều nằm trong cửa sổ generation, kể cả phần dành cho output. Typecheck và bốn unit test đều đạt. Thử trực tiếp `--rerank --search-only` với PostgreSQL và Ollama trả về sáu hạng, bài mô phỏng hàu ở Châu Giang đứng đầu trong lượt thử.
