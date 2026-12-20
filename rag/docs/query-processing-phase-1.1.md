# Phase 1.1 · Tối ưu Query Processing

## Thay đổi

- Một lời gọi Ollama trả về phần phân tích để dựng Query Plan. Prompt bỏ chỉ dẫn so sánh lặp, hai ví dụ dài và trường từ khóa riêng. Ứng dụng bổ sung lượng, đơn vị và từ định lượng từ câu hỏi vào phần phân tích.
- Lexical query dùng các cụm tiếng Anh từ đối tượng, vế so sánh, tiêu chí và yêu cầu bằng chứng trong phần phân tích. Từ của cụm tiếng Anh được đối chiếu với câu hỏi tiếng Anh. Giá trị số được đối chiếu cho cả hai ngôn ngữ. Bản dịch tiếng Việt sang tiếng Anh vẫn phụ thuộc mô hình. Khi phần phân tích thiếu cụm dùng được, ứng dụng dùng biểu thức lexical từ câu hỏi gốc.
- `clarify` tiếp tục kết thúc xử lý trước embedding. `verify` tiếp tục cho phép tìm bằng chứng. Các đường gọi với từ khóa thủ công, plan có sẵn và prompt từ khóa tùy chỉnh vẫn hoạt động.

## Điều kiện đo

- Cùng 26 câu, cùng thứ tự và cùng [expected output của Phase 1](../benchmarks/query-processing-expected.json). Mỗi lượt được làm nóng bằng cùng một câu ngoài tập đo rồi chạy tuần tự, mỗi câu chờ câu trước hoàn tất.
- Ollama 0.40.23 trên cùng máy với Intel Core i5-12500H, RAM 16 GiB và NVIDIA GeForce RTX 3050 Ti Laptop GPU 4 GiB. Ollama báo phân bổ 44% CPU và 56% GPU. Cùng `qwen3:4b` (`359d7dd4bcda`), `temperature=0`, `num_ctx=8192`, `num_predict=1024`, `think=false`, `stream=false`.
- Bản gốc lấy từ `37eb6a33`, Phase 1 lấy từ trạng thái làm việc trước khi sửa. Bản gốc đối chứng dùng cùng giới hạn `num_predict=1024` và cùng cách bỏ số thứ tự câu. Tập đo chỉ gọi `prepareQuery()`, với 0 lượt gọi Generation API.
- Latency đo theo thời gian thực tế của `prepareQuery()` và đọc số token từ phản hồi Ollama. P95 dùng phương pháp nearest-rank. Chấm thủ công theo từng câu, chấp nhận diễn đạt tương đương. Bao phủ đối tượng xét cả đối tượng chung và các vế so sánh trong plan hoặc từ khóa. Ràng buộc phải xuất hiện ngoài trường câu hỏi gốc. Tiêu chí và phạm vi phải có trong cấu trúc so sánh.
- Bảng dùng các lượt đã hoàn tất đủ 26 câu. Lượt phụ của bản gốc với giới hạn mặc định 256 token cho cùng 26 Query Plan như lượt đối chứng 1.024 token. Các lượt thử prompt dở dang không dùng để tính điểm hay latency.

[Dữ liệu bản gốc](../../output/query-processing-phase-1.1/original-controlled.json) · [Dữ liệu Phase 1](../../output/query-processing-phase-1.1/phase1.json) · [Dữ liệu Phase 1.1](../../output/query-processing-phase-1.1/shared-analysis.json)

## Kết quả

| Chỉ số | Bản gốc | Phase 1 | Phase 1.1 | Mục tiêu |
| --- | ---: | ---: | ---: | ---: |
| Intent Accuracy | — | 22/26 | 20/26 | ≥24/26 |
| Entity Coverage | 16/23 | 19/23 | 20/23 | ≥21/23 |
| Constraint Preservation | 6/9 | 6/9 | **9/9** | 9/9 |
| Câu mơ hồ được hỏi lại | 0/6 | 6/6 | **6/6** | 6/6 |
| Câu bị chặn nhầm | 0/20 | 0/20 | **0/20** | 0/20 |
| Trạng thái chính xác trong ba mức | — | 24/26 | 24/26 | — |
| Comparison Criteria Coverage | — | 6/10 | 4/10 | ≥8/10 |
| Comparison Scope | — | 4/9 | 3/9 | ≥7/9 |
| Input tokens, median / P95 | 175 / 189 | 1.274 / 1.288 | 886 / 901 | — |
| Output tokens, median / P95 | 40,5 / 57 | 143 / 219 | 120 / 189 | — |
| Latency, median / P95 | 2,33 / 3,10 s | 11,27 / 16,02 s | **7,71 / 12,21 s** | Giảm ≥40% |

Bản gốc thiếu các trường intent, trạng thái và so sánh có cấu trúc. Trong lượt Phase 1 tuần tự, câu 34 được gán `across_studies`, nên phạm vi đạt 4/9, thấp hơn 5/9 trong báo cáo Phase 1 trước đó. Phase 1.1 giảm median **31,6%** và P95 **23,8%** so với Phase 1. Median đầu vào giảm 30,5% và median đầu ra giảm 16,1%.

| Câu | Regression và kết quả Phase 1.1 |
| --- | --- |
| 1, 2, 21 | Giữ được “phần lớn”, `most` và “một phần” trong phần phân tích. Câu 1 chỉ có `Cirata` trong từ khóa. Câu 2 mất cụm `floating fish cages` ở từ khóa, dù cụm đó có trong phần phân tích. Câu 21 dùng fallback câu hỏi gốc. |
| 7 | Bản gốc dùng `tilapia`, Phase 1 đổi thành `carp`. Phase 1.1 giữ “cá rô phi bột” trong phần phân tích và lexical fallback tiếng Việt. Từ khóa tiếng Anh `tilapia fry` vẫn thiếu. |
| 15, 16 | Cả hai vẫn là `clear` thay vì `verify`. Câu 15 thiếu sinh vật nuôi và mục tiêu loại bỏ dinh dưỡng trong phần phân tích và dùng fallback. Câu 16 giữ yêu cầu bằng chứng nhưng biểu thức từ khóa bỏ hai vế cửa sông và nước thải trại tôm. |
| 19, 143 | Tiếp tục hỏi lại cả hai câu. Câu 19 vẫn diễn giải theo hệ tuần hoàn sinh lý, thiếu nhóm đối chứng hoặc vế so sánh và bị gán `lookup`. Câu 143 ghi phương pháp chưa định danh trong danh sách thiếu và dùng câu hỏi chung, chưa hỏi cụ thể chỉ tiêu cải thiện. |
| 31, 32, 33, 93, 101 | Bị gán `lookup`. Câu 31, 93 và 101 chưa sửa được lỗi intent. Câu 32 và 33 là regression so với Phase 1. Câu 33 giữ tên mysid nhưng mất hai vế thử nghiệm trong phần phân tích. |
| 34 | Đúng intent và hai tiêu chí, vẫn sai phạm vi `across_studies` và lexical query chỉ giữ thời gian cùng chỉ tiêu. |
| 116 | Đúng `synthesize` và dùng `suspended solids` thay cho `turbidity`. Yêu cầu bằng chứng vẫn thiếu liên kết trực tiếp giữa chất rắn lơ lửng và mốc phát triển. |
| 117 | Sửa được phạm vi thành `across_studies` và giữ điều kiện riêng của hai vế. Lexical query dùng fallback câu hỏi gốc. |

Ở bản gốc, các thay thế khoa học rõ gồm `black fly` ở câu 21 và `turbidity` ở câu 116. Ở Phase 1, hai lỗi rõ là `carp` ở câu 7 và `turbidity` ở câu 116. Phase 1.1 loại hai thay thế này trong lượt đo, nhưng có **9/26** lượt dùng lexical fallback, gồm **6/20** câu tiếp tục tìm kiếm. Cơ chế kiểm tra từ vựng cũng có thể bỏ cả một cụm tiếng Anh khi chỉ một từ trong cụm khác cách viết của câu gốc.

## Kết luận

Giữ bản dùng chung phân tích cho từ khóa vì bản này duy trì phát hiện mơ hồ 6/6, giữ 9/9 ràng buộc và sửa lỗi chỉ tiêu ở câu 116. Bản rút prompt còn giữ trường từ khóa riêng đạt median 9,49 giây và tiếp tục sinh `carp` ở câu 7. Các bản thử nén mạnh hơn phát sinh cả bỏ sót câu mơ hồ lẫn chặn nhầm. Bản đã chọn vẫn chưa đạt mục tiêu latency, intent, đối tượng và so sánh. Báo cáo dừng ở Query Processing.

Tám kiểm thử mock và `npm run typecheck` đã qua. Bảng benchmark dùng dữ liệu replay lưu ngày 18/12/2026.
