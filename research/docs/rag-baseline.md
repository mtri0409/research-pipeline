# Đánh giá Hybrid RAG baseline

## Phương pháp

Bộ đánh giá có bảy câu, gồm câu hỏi thực tế, số liệu, phương pháp, kết quả thí nghiệm, tác động probiotics, một cặp Việt–Anh tương đương và một câu ngoài corpus. Evidence được xác định từ PDF gốc trong `outputs/exports/processed_pdfs`, sau đó ánh xạ sang DOI và chỉ số chunk. Tập evidence là các đoạn được gán nhãn trong phép thử nhỏ này. Recall dùng chính tập đó làm mẫu số.

Bốn cấu hình lần lượt dùng vector, keyword, RRF với từ câu hỏi gốc và RRF với từ khóa tiếng Anh tự động. Các cấu hình dùng cùng corpus 34 bài, 1.758 chunks, embedding `qwen3-embedding:0.6b`, LLM `qwen3:4b` và ngân sách 6.500 byte cho tối đa sáu chunks. Cấu hình keyword bỏ qua embedding truy vấn và kiểm tra cosine, vì phép thử đó chỉ dùng tín hiệu full-text.

- **Truy xuất.** Hit@5 đo có ít nhất một chunk gold trong năm kết quả đầu, Recall@5 đo tỷ lệ chunks gold tìm thấy và MRR đo nghịch đảo vị trí của hit đầu tiên trong danh sách trả về. Chỉ các câu có đáp án tham gia ba chỉ số này. Retrieval latency là thời gian chạy SQL, còn bước dịch từ khóa và embedding được đo riêng.
- **Sinh câu trả lời.** Correctness tính theo câu hỏi và xét nội dung liên quan, chính xác. Completeness là tỷ lệ ý bắt buộc được nêu đúng trên các câu có đáp án. Faithfulness là tỷ lệ findings được nội dung truy xuất hỗ trợ. Citation accuracy là tỷ lệ findings có các trích dẫn hỗ trợ đầy đủ ý đã nêu. Câu ngoài corpus được tính đúng khi pipeline từ chối trả lời. Generation latency chỉ tính các lượt gọi LLM sinh câu trả lời.

## Kết quả thực nghiệm

Đã chạy đủ 28 lượt. Retrieval metrics tính trên sáu câu có đáp án cho mỗi cấu hình. Correctness chấp nhận câu trả lời đúng nhưng thiếu chi tiết, phần thiếu được phản ánh trong completeness. Điểm generation đến từ một lượt chấm thủ công dựa trên đáp án, nội dung chunk và trích dẫn.

| Cấu hình | Hit@5 | Recall@5 | MRR | SQL trung bình | Xử lý câu hỏi + embedding |
| --- | ---: | ---: | ---: | ---: | ---: |
| Vector | 66,7% | 37,5% | 0,322 | 8,7 ms | 84,2 ms |
| Keyword | 33,3% | 11,1% | 0,273 | 19,8 ms | 0,4 ms |
| RRF, câu hỏi gốc | 66,7% | 31,9% | 0,478 | 25,6 ms | 88,6 ms |
| RRF, từ khóa tự động | 66,7% | 31,9% | 0,579 | 42,1 ms | 2.657,1 ms |

| Cấu hình | Correctness | Completeness | Faithfulness | Citation accuracy | Generation trung bình | Toàn lượt trung bình |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Vector | 71,4% | 47,2% | 85,7% | 85,7% | 7,59 s | 6,60 s |
| Keyword | 42,9% | 36,1% | 75,0% | 75,0% | 9,61 s | 9,63 s |
| RRF, câu hỏi gốc | 71,4% | 63,9% | 75,0% | 62,5% | 7,76 s | 6,77 s |
| RRF, từ khóa tự động | 100% | 72,2% | 100% | 87,5% | 8,37 s | 9,88 s |

Trên tập thử này, RRF tự động cải thiện MRR so với RRF dùng câu hỏi gốc. Hit@5 và Recall@5 bằng nhau. Vector có Recall@5 cao nhất. Các số độ trễ được đo tại máy local, gồm cả thời gian chờ và khả năng tái sử dụng trạng thái model trong một lượt chạy tuần tự.

### Ca Bacillus tiếng Việt

Lượt chạy CLI trước khi sửa tìm đúng Abstract trang 1 của DOI `10.1007/s10499-023-01136-1`. Câu trả lời nêu đúng bốn chỉ tiêu nước và hai loài Bacillus, đạt 5/6 ý. Liều bị bỏ sót khi ba trong bốn findings dành cho sinh trưởng, chống oxy hóa và miễn dịch.

CLI sau khi sửa tự tạo các cụm `Bacillus`, `water quality`, `shrimp farming` và `whiteleg shrimp`. Nó vẫn truy xuất Abstract tại hạng 1 và đạt 6/6 ý. Kết quả nêu oxy hòa tan tăng, tổng ammonia, nitrite và ammonia không ion hóa giảm, nêu `Bacillus subtilis` và `B. licheniformis`, cùng liều thử `0.01, 0.02, 0.03 g/m³`. Trích dẫn về chất lượng nước xác nhận chiều thay đổi, còn tên loài nằm ở câu khác trong cùng abstract. Ca này vì thế có một finding với trích dẫn chưa hỗ trợ đầy đủ.

### Các lỗi và giới hạn quan sát được

- Câu ngoài corpus trả `insufficient_evidence` ở cả bốn cấu hình. Bước dịch từ khóa từ chối một phản hồi không hợp lệ ở câu hỏi về gen và dùng từ câu hỏi gốc. Một lượt vector-only nhận JSON sinh câu trả lời bị cắt.
- Keyword và RRF dùng câu hỏi gốc từng đoán sai tên hang. RRF tự động tìm đúng huyện và tỉnh nhưng bỏ sót loại hang. Ở câu Eurythoe, RRF tự động xác định đúng nhóm đối chứng nhưng thiếu tên thức ăn pellets.
- Điểm từ bảy câu, trong đó có một cặp dịch tương đương, dùng làm baseline ban đầu. Trích đoạn được lấy nguyên văn từ nguồn, còn mức độ hỗ trợ của đoạn trích cho từng finding vẫn cần chấm nội dung.
