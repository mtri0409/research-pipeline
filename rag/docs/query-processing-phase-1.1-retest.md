# Retest Phase 1.1 · Query Processing

## Điều kiện đo

- Dùng 26 câu và [expected output của Phase 1](../benchmarks/query-processing-expected.json). Các phiên bản chạy lần lượt theo thứ tự bản gốc từ `37eb6a33`, snapshot cuối Phase 1 và snapshot Phase 1.1 lưu trước rollback. Mỗi phiên bản làm nóng model với cùng một câu ngoài tập đo.
- Cùng Ollama 0.40.24 và `qwen3:4b` (`359d7dd4bcda`). Cấu hình chung là `temperature=0`, `num_ctx=8192`, `num_predict=1024`, `think=false`, `stream=false`. Bản gốc dùng cùng giới hạn đầu ra và cùng bước bỏ số thứ tự câu để làm đối chứng.
- Cùng Intel Core i5-12500H, RAM 16 GiB và NVIDIA GeForce RTX 3050 Ti Laptop GPU 4 GiB. Các số dưới đây thuộc lượt retest ngày 19/12/2026 trên Ollama 0.40.24. [Báo cáo lần trước](query-processing-phase-1.1.md) dùng Ollama 0.40.23.
- Mỗi ca đo thời gian thực tế của `prepareQuery()`. Token lấy từ phản hồi Ollama, P95 dùng nearest-rank. Replay có 0 lượt gọi Generation API. Chấm theo từng câu, chấp nhận diễn đạt tương đương. Đối tượng và ràng buộc phải xuất hiện ngoài trường câu hỏi gốc. Tiêu chí và phạm vi được chấm trong cấu trúc so sánh.

[Replay bản gốc](../../output/query-processing-phase-1.1/retest-20261219-150751/original.json) · [Replay Phase 1](../../output/query-processing-phase-1.1/retest-20261219-150751/phase1.json) · [Replay Phase 1.1](../../output/query-processing-phase-1.1/retest-20261219-150751/phase1.1.json)

## Kết quả

| Chỉ số | Bản gốc | Phase 1 | Phase 1.1 | Mục tiêu |
| --- | ---: | ---: | ---: | ---: |
| Intent Accuracy | — | 22/26 | 20/26 | ≥24/26 |
| Entity Coverage | 16/23 | 19/23 | 20/23 | ≥21/23 |
| Constraint Preservation | 6/9 | 6/9 | **9/9** | 9/9 |
| Câu mơ hồ được hỏi lại | 0/6 | 6/6 | **6/6** | 6/6 |
| Câu bị chặn nhầm | 0/20 | 0/20 | **0/20** | 0/20 |
| Trạng thái đúng trong ba mức | — | 24/26 | 24/26 | — |
| Comparison Criteria Coverage | — | 6/10 | 4/10 | ≥8/10 |
| Comparison Scope | — | 4/9 | 3/9 | ≥7/9 |
| Lexical fallback | 0/26 | 1/26 | 9/26 | — |
| Input tokens, median / P95 | 175 / 189 | 1.274 / 1.288 | 886 / 901 | — |
| Output tokens, median / P95 | 41 / 57 | 144 / 219 | 122,5 / 192 | — |
| Latency, median / P95 | 2,09 / 3,10 s | 12,10 / 17,24 s | 8,91 / 13,17 s | Giảm ≥40% so với Phase 1 |

Bản gốc thiếu các trường intent, trạng thái và so sánh có cấu trúc. Phase 1.1 giảm latency median **26,3%** và P95 **23,6%**. Median token đầu vào giảm 30,5% và median đầu ra giảm 14,9%.

## Từ khóa và các regression còn lại

| Câu | Kết quả Phase 1.1 |
| --- | --- |
| 1, 2, 21 | Giữ “phần lớn”, `most` và “một phần”. Câu 1 chỉ giữ `Cirata` trong từ khóa, câu 2 bỏ cụm `floating fish cages` ở từ khóa và câu 21 dùng lexical fallback tiếng Việt. |
| 7 | Bản gốc dùng `tilapia`, Phase 1 sinh `carp experiment`. Phase 1.1 giữ “cá rô phi bột” trong phân tích và dùng lexical fallback tiếng Việt. Cụm tiếng Anh `tilapia fry` vẫn thiếu. |
| 15, 16 | Vẫn gán `clear` thay cho `verify`. Câu 15 thiếu sinh vật nuôi và mục tiêu xử lý dinh dưỡng, rồi dùng fallback. Câu 16 bỏ hai vế môi trường khỏi lexical query. |
| 19, 143 | Cả hai được hỏi lại. Câu 19 vẫn bị gán `lookup`, diễn giải theo hệ tuần hoàn sinh lý và thiếu nhóm đối chứng. Câu 143 hỏi chung, chưa nêu rõ cần định danh cả phương pháp và chỉ tiêu cải thiện. |
| 31, 32, 33, 93, 101 | Cả năm bị gán `lookup`. Câu 32 và 33 tụt so với Phase 1. Câu 33 giữ mysid trong phân tích nhưng mất hai vế thử nghiệm. |
| 34 | Giữ hai tiêu chí, gán phạm vi `across_studies` thay cho `within_study`. Lexical query chỉ giữ thời gian và chỉ tiêu. |
| 116 | Chuyển từ `compare` sang `synthesize` và dùng `suspended solids` thay cho `turbidity`. Yêu cầu bằng chứng vẫn thiếu liên kết trực tiếp giữa chất rắn lơ lửng và mốc phát triển. |
| 117 | Đúng phạm vi `across_studies` và giữ điều kiện riêng của hai vế. Lexical query dùng fallback tiếng Việt. |

Bản gốc còn dùng `black fly` sai ở câu 21 và `turbidity` ở câu 116. Hai thay thế `carp` và `turbidity` của Phase 1 biến mất ở Phase 1.1. Trong 9 ca fallback của Phase 1.1, 6 ca thuộc nhóm tiếp tục tìm kiếm (7, 15, 21, 23, 31, 117). Việc lấy từ khóa từ phân tích giúp tránh một đầu ra riêng mâu thuẫn, nhưng làm mất từ khóa tiếng Anh khi mô hình trả cụm tiếng Việt. Với câu hỏi tiếng Anh, kiểm tra từng từ cũng có thể loại cả cụm chỉ vì khác cách diễn đạt.

Phase 1.1 đạt mục tiêu phát hiện mơ hồ và bảo toàn ràng buộc. Các mục tiêu latency, intent, đối tượng và so sánh vẫn chưa đạt. Lượt retest dùng các snapshot riêng từ thư mục benchmark, với 0 lần cập nhật mã chạy của bản rollback.
