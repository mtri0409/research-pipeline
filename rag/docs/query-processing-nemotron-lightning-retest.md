# Retest Query Processing · Nemotron 3.5 Lightning

Đã chạy tuần tự 26 câu theo expected output Phase 1. Query Processing dùng prompt và parser Phase 1 sau rollback, qua `nvidia/nemotron-3.5-lightning:free` trên OpenRouter. Cả 26 phản hồi có số token. Replay chỉ gọi `prepareQuery()`. [Kết quả Nemotron](../../output/query-processing-phase-1.1/nemotron-lightning-retest.json)

| Chỉ số | Qwen3:4B Phase 1, lượt trước | Nemotron Lightning |
| --- | ---: | ---: |
| Intent Accuracy | 22/26 | 19/26 |
| Câu mơ hồ được hỏi lại | 6/6 | 4/6 |
| Câu bị chặn nhầm | 0/20 | 0/20 |
| Phạm vi so sánh đúng | 4/9 | 4/9 |
| Ca có cảnh báo từ khóa hoặc phân tích | 1/26 | 13/26 |
| Lexical fallback | 1/26 | 8/26 |
| Latency median / P95 | 12,10 / 17,24 s | 1,85 / 2,79 s |
| Input tokens median / P95 | 1.274 / 1.288 | 2.000,5 / 2.015 |
| Output tokens median / P95 | 144 / 219 | 145,5 / 208 |

Hai lượt dùng hạ tầng suy luận khác nhau. Số đo phản ánh thời gian đầu-cuối của từng cấu hình, gồm cả thời gian gọi OpenRouter. [Lượt Qwen3:4B](../../output/query-processing-phase-1.1/retest-20261219-150751/phase1.json)

- Nemotron bỏ sót câu 19 và 143. Parser không giữ được phần phân tích của sáu câu 15, 19, 31, 32, 34 và 143. Năm ca vẫn dùng từ khóa tự động, riêng câu 15 dùng fallback.
- Câu 1, 2 và 21 giữ được “phần lớn”, `most` và “một phần”. Câu 15 thiếu trạng thái, còn câu 16 vẫn là `clear` thay vì `verify`.
- Câu 7 giữ cá rô phi nhưng mất giai đoạn cá bột và dùng fallback. Câu 116 nhận đúng `synthesize` và `suspended solids`, nhưng tự suy diễn thành `mosquito larvae` và dùng fallback.
- Câu 101 và 117 có phạm vi đúng. Câu 101 bỏ tiêu chí về giới hạn so sánh trực tiếp. Câu 117 thêm `laboratory` vào từ khóa dù câu hỏi nêu thử nghiệm ngoài thực địa.
