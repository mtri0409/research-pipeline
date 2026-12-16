# Phase 2 · Context Optimization

## Phạm vi và phương pháp

Thí nghiệm dùng lại 40 câu, nhãn và danh sách ứng viên theo thứ tự từ checkpoint `baseline_v1`. Retrieval, RRF, model embedding, schema và system prompt được giữ theo baseline. Trình đánh giá kiểm tra digest của model chat và hash của prompt trước khi gọi generation. Bộ chọn chỉ nhận câu hỏi và các ứng viên đã xếp hạng. Gold IDs chỉ được dùng sau bước chọn để tính metric.

Ở baseline, context dùng tối đa sáu chunk và 6.500 byte cho cả JSON. Một chunk không vừa phần ngân sách còn lại bị bỏ nguyên khối. Có 21 lượt bỏ chunk gold vì giới hạn byte và một lượt vì giới hạn số chunk.

Phase 2 dùng BPE của model Qwen đã cài trong Ollama. Ngân sách user payload gồm JSON, câu hỏi và chỉ dẫn hiện hành. Từ cửa sổ generation 8.192 token, script trừ token system prompt, 64 token đệm cho chat template và 640 token cho câu trả lời. Do đó mức yêu cầu 8.192 bị chặn ở dung lượng thực tế còn lại. Bảng được chọn nguyên khối. Đoạn văn giống hệt được loại trong cùng tài liệu sau khi chuẩn hóa khoảng trắng để phát hiện trùng; văn bản xuất cho LLM giữ nguyên văn. Thứ tự RRF được giữ nguyên. [Qwen2 pre-tokenizer trong llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/src/unicode.cpp) · [Ollama Chat metrics](https://docs.ollama.com/api/chat)

Latency tổng cộng thời gian query processing, embedding và retrieval đã ghi trong baseline với thời gian chọn context và generation đo ở Phase 2. Phép đo tách bước nạp tokenizer lần đầu khỏi mỗi lượt chọn context. Chấm câu trả lời theo cùng rubric và cùng 14 câu định lượng của baseline. Pilot được chọn từ tập này, nên kết quả 40 câu chưa phải phép đo trên một tập độc lập.

## Ma trận Context Selection

Đã thử trước trên Q003, Q017, Q031, Q036 và Q037 rồi đo lại cả 40 câu bằng chín cấu hình. Precision và Recall là trung bình theo câu trên bộ gold giới hạn đã dùng ở baseline. Số câu giữ evidence tính trên 36 câu có đáp án. Mức 30 chunk cho phép xét tất cả ứng viên hybrid hiện có.

| Token yêu cầu | Tối đa chunk | Recall pilot | Context Recall | Context Precision | Câu có gold | Chunk trung bình |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2.048 | 6 | 10,0% | 44,9% | 13,4% | 19/36 | 4,6 |
| 2.048 | 12 | 10,0% | 44,9% | 13,1% | 19/36 | 4,8 |
| 2.048 | 30 | 10,0% | 44,9% | 13,1% | 19/36 | 4,8 |
| 4.096 | 6 | 70,0% | 69,9% | 14,8% | 28/36 | 6,0 |
| 4.096 | 12 | 70,0% | 72,7% | 11,5% | 28/36 | 8,4 |
| 4.096 | 30 | 70,0% | 72,7% | 11,5% | 28/36 | 8,6 |
| 8.192 | 6 | 70,0% | 69,9% | 14,8% | 28/36 | 6,0 |
| 8.192 | 12 | 70,0% | 78,2% | 8,3% | 30/36 | 12,0 |
| 8.192 | 30 | 90,0% | 82,4% | 7,7% | 31/36 | 14,2 |

Mức 4.096 token với 12 chunk đạt ngưỡng recall mà chỉ thêm khoảng 2,4 chunk trung bình so với cap 6. Cho phép 30 chunk ở cùng mức token không tăng recall. Mức 8.192/30 đưa được Q036 và Q037 thêm một chunk gold mỗi câu, đồng thời giảm precision.

## Pilot generation và cấu hình chọn

| Token / cap | Correctness | Completeness | Numerical accuracy | Generation trung bình |
| --- | ---: | ---: | ---: | ---: |
| 2.048 / 12 | 1/5 | 30% | 1/4 | 13,58 s |
| 4.096 / 6 | 3/5 | 70% | 3/4 | 16,94 s |
| **4.096 / 12** | **4/5** | 80% | **4/4** | 17,87 s |
| 8.192 / 30 | **4/5** | 90% | **4/4** | 34,48 s |

Chọn **4.096 token / 12 chunk** làm mặc định. Bốn ca Q003, Q017, Q031 và Q036 có kết quả đúng. Ở Q036, đoạn gold từ abstract vẫn nằm ngoài context, nhưng bảng ShrimpDiseaseBD trong context cung cấp số 1.149 ảnh. Q037 vẫn có lỗi. Ngân sách lớn có thêm bằng chứng KoboCollect cho Q037, song câu trả lời vẫn thêm chi tiết địa điểm thiếu căn cứ.

## Kết quả đầy đủ với cấu hình đã chọn

Đã chạy và chấm đủ 40 câu, dùng lại năm kết quả pilot của chính cấu hình này. Cả 40 lượt generation hoàn tất.

| Metric | Baseline v1 | Phase 2 | Mục tiêu |
| --- | ---: | ---: | --- |
| Context Recall | 40,7% | **72,7%** | Đạt ≥ 70% |
| Correctness | 62,5% (25/40) | **70,0% (28/40)** | Chưa đạt ≥ 75% |
| Completeness | 59,3% | **71,8%** | Chưa đạt ≥ 75% |
| Numerical Accuracy | 50,0% (7/14) | **85,7% (12/14)** | Đạt ≥ 70% |
| Context Precision | 15,0% | 11,5% | Theo dõi |
| Citation Accuracy | 69,2% | 71,4% | Theo dõi |
| Faithfulness | 71,2% | 75,0% | Theo dõi |
| Abstention | 50,0% (2/4) | 50,0% (2/4) | Theo dõi |

Số câu có ít nhất một chunk gold trong context tăng từ **18 lên 28 trong 36 câu có đáp án**. Context trung bình là 8,45 chunk và 3.971 token payload. Trên đủ 40 lượt, Ollama báo trung bình 4.291 token đầu vào, cao nhất 4.445. Ước tính của bộ đếm cộng đệm cao hơn số token đầu vào Ollama báo 48–49 token. Tất cả lượt đều còn đủ ngân sách 640 token output trong cửa sổ 8.192.

| Latency | Baseline v1 | Phase 2 |
| --- | ---: | ---: |
| Context Selection trung bình | 2,34 ms | 32,30 ms |
| Generation trung bình | 8,94 s | 15,67 s |
| Tổng trung bình | 11,35 s | 18,11 s |
| Tổng P50 | 10,30 s | 15,83 s |
| Tổng P95 | 16,60 s | 27,32 s |

Context rộng hơn giúp đo đúng bảng ở Q003 và phạm vi lipid ở Q016. Tuy nhiên, Q004 và Q005 nêu sai tên hang dù đoạn trích ghi đúng. Q010 và Q025 từ chối dù context có đáp án. Q038 gán giá trị DO của T3 cho liều chưa thử. Đây là các ví dụ cho thấy độ phủ bằng chứng tăng mà chất lượng trả lời chưa đạt cả hai mục tiêu còn lại. Precision giảm và độ trễ trung bình tăng khoảng 6,76 giây.

Đã đối chiếu cả 360 lượt chọn context với nguồn retrieval. Các chunk được chọn theo thứ tự RRF và mọi đoạn trích khớp nguyên văn. Kiểm tra xác nhận 294 khối bảng xuất hiện nguyên vẹn qua các cấu hình. Hash của 40 retrieval checkpoint vẫn khớp với cấu hình đã lưu.
