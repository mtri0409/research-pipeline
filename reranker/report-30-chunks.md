# Kết quả reranker trên 30 chunk

**Câu hỏi** — Bacillus ảnh hưởng thế nào đến chất lượng nước nuôi tôm?

Model `BAAI/bge-reranker-v2-m3` chạy trên CPU với `batch_size=2`, `use_fp16=False` và điểm chuẩn hóa. Mẫu gồm 10 chunk đầu có nội dung ngoài phần References từ mỗi bài Bacillus, Eurythoe và Sinodina trong `outputs/docling`. Thứ tự đầu vào được xáo với seed 42.

| Chỉ số | Kết quả |
| --- | ---: |
| Nạp model | 17,60 giây |
| Chấm 30 chunk | 24,89 giây |
| Thời gian chấm trung bình trên mỗi chunk | 0,83 giây |

| Hạng | Điểm | Bài | Chunk | Nội dung |
| ---: | ---: | --- | --- | --- |
| 1 | 0.75770 | Bacillus | SEM_0002 | Tóm tắt nghiên cứu |
| 2 | 0.64698 | Bacillus | SEM_0005 | Giới thiệu probiotics |
| 3 | 0.54863 | Bacillus | SEM_0001 | Tiêu đề bài |
| 4 | 0.06751 | Bacillus | SEM_0006 | Thiết kế thí nghiệm |
| 5 | 0.00652 | Bacillus | SEM_0004 | Bệnh đốm đen ở tôm |
| 6 | 0.00080 | Eurythoe | SEM_0008 | Nuôi Eurythoe |
| 7 | 0.00065 | Sinodina | SEM_0001 | Nhãn Research Article |
| 8 | 0.00050 | Bacillus | SEM_0007 | Phương pháp đo chất lượng nước |
| 9 | 0.00038 | Bacillus | SEM_0003 | Giới thiệu tôm thẻ chân trắng |
| 10 | 0.00027 | Sinodina | SEM_0002 | Tiêu đề và tác giả |
| 11 | 0.00019 | Eurythoe | SEM_0006 | Bảng thành phần dinh dưỡng |
| 12 | 0.00017 | Bacillus | SEM_0009 | Phân tích thành phần cơ thể |
| 13 | 0.00017 | Eurythoe | SEM_0002 | Tóm tắt nghiên cứu |
| 14 | 0.00016 | Eurythoe | SEM_0004 | Phân bố Eurythoe |
| 15 | 0.00015 | Eurythoe | SEM_0007 | Tập tính kiếm ăn |
| 16 | 0.00013 | Bacillus | SEM_0010 | Enzyme tiêu hóa |
| 17 | 0.00010 | Eurythoe | SEM_0003 | Bối cảnh nuôi trồng thủy sản |
| 18 | 0.00010 | Eurythoe | SEM_0005 | Tập tính sinh sống |
| 19 | 0.00010 | Sinodina | SEM_0008 | Phương pháp nghiên cứu hình thái |
| 20 | 0.00010 | Bacillus | SEM_0008 | Đo tăng trưởng của tôm |
| 21 | 0.00009 | Eurythoe | SEM_0010 | So sánh thành phần dinh dưỡng |
| 22 | 0.00004 | Sinodina | SEM_0003 | Thông tin bài và ngày chấp nhận |
| 23 | 0.00004 | Sinodina | SEM_0009 | Phân tích phân tử |
| 24 | 0.00003 | Eurythoe | SEM_0001 | Tiêu đề và tác giả |
| 25 | 0.00003 | Eurythoe | SEM_0009 | Hình minh họa bể nuôi |
| 26 | 0.00002 | Sinodina | SEM_0005 | Giới thiệu chi Sinodina |
| 27 | 0.00002 | Sinodina | SEM_0007 | Thu thập và bảo quản mẫu |
| 28 | 0.00002 | Sinodina | SEM_0006 | Bối cảnh hang đá vôi |
| 29 | 0.00002 | Sinodina | SEM_0004 | Tóm tắt nghiên cứu |
| 30 | 0.00002 | Sinodina | SEM_0010 | Công cụ phân tích phân tử |

Thứ hạng dùng điểm trước khi làm tròn. DOI của ba bài lần lượt là `10.1007/s10499-023-01136-1`, `10.1007/s10499-025-02407-9` và `10.3897/zookeys.1186.112657`.
