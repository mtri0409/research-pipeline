# Phase 3 · Generation Optimization

## Phương pháp

Dùng lại 40 câu cùng các context checkpoint 4.096 token / 12 chunk của Phase 2. Mỗi file context được băm SHA-256 trong lúc đánh giá. Retrieval và RRF được tái sử dụng từ checkpoint, còn Ollama phải phục vụ đúng digest Qwen3:4B đã dùng ở Phase 2. Rubric và 14 câu đánh giá số liệu giữ theo Phase 2.

Pilot gồm Q004, Q005, Q010, Q025, Q037 và Q038. Bản `prompt` chỉ đổi chỉ dẫn hệ thống. Bản `evidence-first` dùng cùng chỉ dẫn và khai báo danh sách ID trích dẫn trước trường văn bản trong schema. Bản `focused` thay chỉ dẫn ngay sau context, trên nền `evidence-first`. Bản `direct` dựa trên `prompt` và gộp điều kiện vào cùng finding với kết quả để chúng dùng chung citation. Hậu kiểm số liệu được chạy lại trên chính từng đầu ra model để cô lập ảnh hưởng của nó, không thêm lượt generation.

## Lỗi trong Phase 2

| Câu | Lỗi | Bằng chứng trong context cố định |
| --- | --- | --- |
| Q004, Q005 | Trả lời Xiaoliao Cave nhưng dẫn mô tả mẫu chuẩn ghi tên khác. | Mô tả mẫu chuẩn ghi Xiangshuiqing Cave ở Shilin, Yunnan, China. Bảng dữ liệu mẫu dùng tên Xiaoliao Cave cho voucher GBZD-676. Đoạn tóm tắt nêu hang đá vôi ở Shilin, Yunnan. |
| Q010 | Trả thiếu evidence. | Tiêu đề và phần tóm tắt nêu hệ thống tuần hoàn RAS và ao đất. |
| Q025 | Trả thiếu evidence. | Bài tổng quan nêu hai kỹ thuật dry và semi-wet trong cùng một câu. |
| Q037 | Thêm phân nhóm ảnh và trích nghiên cứu cá da trơn cho vế khảo sát. | Context hỗ trợ ảnh điện thoại thông minh và việc thu thập tại trại tôm. Thông tin về phương pháp khảo sát KoboCollect của nghiên cứu thứ hai nằm ngoài context. |
| Q038 | Gán DO của T3 cho liều 0,05 g/m³. | Các mức thử là 0, 0,01, 0,02 và 0,03 g/m³. Bảng DO không có nhóm 0,05 g/m³. |

## Pilot

| Cấu hình | Correctness | Completeness | Faithfulness | Citation Accuracy | Abstention | Generation TB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Phase 2 | 0/6 | 20% | 0% | 0% | 0/1 | 16,21 s |
| `prompt` | 2/6 | 30% | 16,7% | 16,7% | 1/1 | 20,81 s |
| `evidence-first` | 3/6 | 50% | 75,0% | 66,7% | 0/1 | 31,43 s |
| `focused` | 3/6 | 40% | 100% | 100% | 0/1 | 27,67 s |
| `direct` | 4/6 | 70% | 33,3% | 44,4% | 1/1 | 19,67 s |
| `direct` có hậu kiểm | 3/6 | 60% | 25,0% | 50,0% | 1/1 | 19,67 s |

Chọn họ cấu hình `direct` để chạy 40 câu vì có nhiều câu trả lời đúng nhất và độ phủ ý cao nhất trong pilot. Sau đó đối chiếu đầu ra trước và sau hậu kiểm trên cùng lượt generation. `focused` trích nguyên văn nhiều hơn, nên Faithfulness và Citation Accuracy cao trong pilot dù có finding lặp tiêu đề hoặc lạc sang nghiên cứu cá da trơn ở Q037. Correctness và Completeness tính trực tiếp mức độ trả lời câu hỏi để phản ánh những ca đó.

Ở Q025, `focused` chọn đúng ID chứa hai kỹ thuật nhưng điền nguyên câu hỏi vào trường văn bản. Bộ kiểm tra loại câu nhắc lại. `direct` nêu trực tiếp cả hai kỹ thuật. Ở Q037, `direct` trả lời đúng phần về ảnh chụp tại trại và thiết bị, nhưng còn đưa thông số camera mà các đoạn được dẫn không chứa. Hậu kiểm bỏ cả finding này. Kết quả sau lọc mất phần đúng cùng với phần trích dẫn thiếu.

## Cách tính kết quả

Correctness tính theo câu và cho phép trả lời đúng một phần khi phần còn lại thiếu căn cứ. Completeness tính tỷ lệ ý đúng theo từng câu có đáp án rồi lấy trung bình. Numerical Accuracy dùng 14 câu định lượng đã chốt ở Phase 2. Faithfulness kiểm tra nội dung từng finding trên toàn context, còn Citation Accuracy yêu cầu các đoạn được dẫn hỗ trợ nội dung của finding. Tỷ lệ finding thiếu căn cứ được dùng làm chỉ báo hallucination và bằng phần bù của Faithfulness. Abstention tính trên bốn câu không có đáp án.

Tổng latency cộng thời gian xử lý truy vấn, retrieval và Context Selection từ Phase 2 với thời gian generation đo lại. Biến thể có hậu kiểm cộng thêm thời gian chạy bộ lọc. Số token lấy trực tiếp từ counters của Ollama. JSON schema và bộ phân tích kiểm tra cấu trúc, số lượng findings và ID trích dẫn. Các trích đoạn trả về được lấy nguyên văn từ checkpoint. Hậu kiểm số liệu dò số và đơn vị nhận dạng được trong đoạn được dẫn. Nó có thể xác nhận số xuất hiện trong một bảng, nhưng chưa xác nhận số thuộc đúng hàng hay cột trong mọi trường hợp. Các lỗi quy gán giữa nhóm, nghiên cứu và nguồn vẫn được chấm theo từng câu.

## Kết quả 40 câu

| Metric | Phase 2 | `direct` | `direct` có hậu kiểm | **Phase 2 có hậu kiểm** | Mục tiêu |
| --- | ---: | ---: | ---: | ---: | ---: |
| Correctness | 70,0% (28/40) | 75,0% (30/40) | 72,5% (29/40) | **75,0% (30/40)** | ≥ 80% |
| Completeness | 71,8% | 76,4% | 73,6% | **69,4%** | ≥ 80% |
| Numerical Accuracy | 85,7% (12/14) | 71,4% (10/14) | 71,4% (10/14) | **85,7% (12/14)** | ≥ 85,7% |
| Faithfulness | 75,0% | 83,1% | 83,6% | **82,0%** | ≥ 90% |
| Citation Accuracy | 71,4% | 66,1% | 70,9% | **80,0%** | ≥ 90% |
| Abstention | 50,0% (2/4) | 100,0% (4/4) | 100,0% (4/4) | **75,0% (3/4)** | ≥ 75% |
| Finding thiếu căn cứ | 25,0% (14/56) | 16,9% (10/59) | 16,4% (9/55) | **18,0% (9/50)** | Theo dõi |

| Latency và token | Phase 2 | `direct` | **Phase 2 có hậu kiểm** |
| --- | ---: | ---: | ---: |
| Generation TB | 15,67 s | 18,19 s | 15,67 s |
| Tổng TB | 18,110 s | 20,629 s | 18,110 s |
| Tổng P50 | 15,83 s | 17,81 s | 15,83 s |
| Tổng P95 | 27,32 s | 40,43 s | 27,32 s |
| Input tokens TB | 4.291,2 | 4.218,2 | 4.291,2 |
| Output tokens TB | 98,6 | 118,4 | 98,6 |
| Hậu kiểm TB | — | — | 0,30 ms |

Cả 40 lượt `direct` hoàn tất. Các cấu hình hậu kiểm dùng lại chính đầu ra đã lưu của từng cấu hình. Không có lượt LLM bổ sung. Đã kiểm lại SHA-256 của 40 context và đối chiếu nguyên văn 92 đoạn trích của `direct`, 85 đoạn sau hậu kiểm của `direct` và 109 đoạn của cấu hình chọn. Mọi ID và trích đoạn đều thuộc đúng context checkpoint. Citation Accuracy trong bảng đo mức hỗ trợ về nội dung, ngoài việc xác thực ID và nguyên văn.

## Cấu hình chọn và lỗi còn lại

Mặc định của RAG CLI dùng **prompt Phase 2 kèm hậu kiểm số liệu và nguồn**. Cấu hình này cùng Correctness với `direct`, giữ Numerical Accuracy 12/14, đạt Citation Accuracy cao nhất trong các lượt 40 câu và chỉ thêm trung bình 0,30 ms hậu kiểm. Nó đạt hai trong sáu mục tiêu. Completeness giảm 2,3 điểm phần trăm so với Phase 2 vì một finding thiếu căn cứ có thể chứa cả phần đúng cần giữ.

- Hậu kiểm loại sáu finding từ đầu ra Phase 2. Q029 giữ được nhóm cá biển và bỏ tỷ lệ 51% sai. Q038 chuyển sang thiếu bằng chứng do nguồn không có liều 0,05 g/m³. Q032 mất giá trị TAN đúng vì finding chỉ trích tiêu đề bảng. Q039 vẫn có câu nhắc lại không được nhận diện là echo nguyên văn.
- Trên `direct`, hậu kiểm cùng tài liệu chặn finding Q032 ghép tỷ lệ thay nước từ một bài với TAN từ bài khác. Q036 vẫn gán 198 ảnh Black Gill thành ảnh khỏe dù cả 198 và 403 đều xuất hiện trong bảng được dẫn. Q023 còn dịch mương thành ống sau khi chuẩn hóa số viết bằng chữ.
- `direct` sửa được các ca từ chối nhầm Q010 và Q025, nhưng những ca này vẫn còn trong cấu hình mặc định đã chọn. Q004 và Q005 vẫn có xung đột tên hang giữa bảng và mô tả mẫu. Q037 vẫn bị giới hạn bởi context thiếu phương pháp khảo sát và citation chưa đủ cho phần camera.

Pilot là sáu ca đã biết lỗi thuộc chính bộ 40 câu. Chấm điểm và chọn mặc định đều dựa trên bộ này. Khả năng tổng quát hóa vẫn cần được đo trên một tập độc lập có câu hỏi, tài liệu và trường hợp thiếu bằng chứng mới.

## Kiểm tra

Unit tests và typecheck của database đều đạt trong đợt đánh giá.
