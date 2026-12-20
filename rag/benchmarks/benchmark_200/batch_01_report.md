# Benchmark RAG 200 câu — Batch 1

## Phân bổ thực tế

| Hạng mục | Kết quả |
|---|---|
| Record | 20, từ Q0001 đến Q0020 |
| Câu hỏi độc lập về ngữ nghĩa | 17 |
| Cặp Việt–Anh | 3 cặp, tương ứng 6 record |
| Loại A / B / C / D / E / F / G / H | 3 / 3 / 2 / 3 / 3 / 2 / 2 / 2 |
| Easy / Medium / Hard | 6 / 9 / 5 |
| Việt / Anh | 14 / 6 |
| Development / Validation / Test | 5 / 5 / 10 |
| Expected behavior | 18 `answer`, 1 `clarify`, 1 `correct_premise`, 0 `abstain` |
| DOI có bằng chứng | 13 |

`answerable` là khả năng giải quyết câu hỏi với ngữ cảnh cho sẵn. Vì vậy Q0019 cần làm rõ và có `answerable: false`, còn Q0020 có đủ bằng chứng đính chính và có `answerable: true`. Hai nguồn của Q0019 minh họa sự nhập nhằng, nên các nhóm này không bắt buộc để chấm lời yêu cầu làm rõ.

Hai record F dùng chung một câu hỏi song ngữ nối nghiên cứu nuôi hàu ở cửa sông với nghiên cứu cá rô phi và Spirulina trong nước thải tôm. Câu hỏi yêu cầu phân biệt bối cảnh và loại bằng chứng, tránh suy ra hệ nào xử lý hiệu quả hơn từ hai thiết kế khác nhau. Căn cứ chấm H được thống kê riêng với các suất A–G theo DOI.

Đã kiểm tra trùng văn bản chuẩn hóa với 76 câu từ bộ 30 câu, lượt 50 câu và bản lưu cũ. Khi rà theo dữ kiện, câu ứng viên về các thành phố khảo sát tại Bờ Biển Ngà trùng Q14 trong bộ 50 câu và được thay bằng câu hỏi về loại địa điểm tiếp cận người mua. Ba cặp song ngữ có cùng split. Việc chọn câu và chia tập dựa trên tài liệu, không dùng kết quả retrieval.

## Xác thực Gold Evidence

- **20/20 record** có trích đoạn được kiểm tra trên đúng trang PDF gốc trong `D:/VNF/research/raw_data/`. Hash PDF khớp metadata của các nguồn sử dụng. `VERIFIED` chỉ xác nhận phần bằng chứng PDF và đáp án đã đối chiếu, còn độ phủ index có trường xác minh riêng.
- **35/35 lượt bằng chứng** theo record ánh xạ được về semantic chunks đúng DOI và trang. Cột `pdf_page` dùng số trang vật lý tính từ 1. Trích đoạn được lấy từ lớp văn bản PDF, chuẩn hóa khoảng trắng và trong một số trường hợp nối lại từ bị ngắt ở cuối dòng.
- Các số liệu trong batch trích từ câu văn có điều kiện và đơn vị đi kèm. Batch này không chọn ô bảng làm nguồn gold. Điểm cần lưu ý khi chấm là 0,50 mg hoạt chất/L là LOEC về kích thước cơ thể trong thử nghiệm atrazine 28 ngày, còn kết quả cấp tính so sánh ở Q0018 có thời lượng 96 giờ. Q0017 giữ nguyên ý nghĩa thống kê và các nhóm dẫn đầu theo từng chỉ tiêu.
- Mỗi mục trong `gold_evidence_groups` là một nhóm bằng chứng. Các mục trong `alternatives` là các nguồn thay thế được chấp nhận trong cùng nhóm. Trang và trích đoạn PDF giữ vai trò định danh bằng chứng khi pipeline đổi cách chia chunk.

## Độ phủ chunk và index

| Nguồn đếm | Chunks | Kết quả |
|---|---:|---|
| Semantic chunks trích xuất trên đĩa | 1.758 | Đã đếm trực tiếp cho 34 DOI |
| PostgreSQL và index hiện tại | Chưa xác minh | Endpoint cấu hình cổng 5436 trả `ECONNREFUSED`. Dịch vụ ở cổng 5432 trả `28P01` với cấu hình xác thực hiện có |
| Lượt benchmark lưu ngày 16/12/2026 | 1.473 | Số PostgreSQL và số embedding được ghi trong manifest lịch sử |
| Chênh lệch trích xuất với manifest lịch sử | 285 | Chênh lệch số học; chưa xác minh chênh lệch hoặc nguyên nhân trên DB hiện tại |

Phép đếm dự kiến dùng giao dịch PostgreSQL chỉ đọc để so DOI và metadata chunk, kiểm tra nội dung thực sự được lưu và embedding khớp model/digest hiện hành. Kết nối chưa thành công nên không có kết quả truy vấn live. Không thực hiện thay đổi DB, truy hồi theo câu hỏi hoặc chạy benchmark end-to-end.

- `indexed` dùng khi PDF evidence có nội dung tương ứng trên index live. Khi kiểm tra live, cần đối chiếu riêng khả năng truy cập qua lexical và embedding.
- `not_indexed` dùng khi bằng chứng xuất hiện trong semantic chunks nhưng kiểm tra live xác nhận nội dung chưa có trong index.
- `missing_from_chunks` dùng khi PDF gốc có bằng chứng và đã kiểm tra semantic chunks mà vẫn xác nhận thiếu.
- `null` biểu thị chưa xác minh được một trong ba trạng thái. Cả 35 lượt hiện có `coverage_verification: live_index_unavailable`, với semantic ID đã xác định và DB chunk ID để trống. Không phát hiện bằng chứng nào thiếu trong semantic chunks của batch này.

## Câu cần kiểm tra thủ công

| Câu | Điểm cần rà độc lập |
|---|---|
| Q0012 | Diễn giải chênh lệch tăng trưởng và chỉ số sản xuất, giữ nguyên ý nghĩa thống kê và tính dè dặt về tử vong ở một bể |
| Q0013 | Phạm vi kết luận cho Eurythoe spec. 1 và cách cộng khối lượng các mảnh |
| Q0014 | Phân biệt cơ chế thiếu oxy theo mô hình với vai trò bổ sung của nuôi hàu |
| Q0015–Q0016 | Tương đương ngữ nghĩa hai bản; không suy ra thứ hạng hiệu quả giữa hai môi trường |
| Q0019–Q0020 | Tiêu chí để chấp nhận lời làm rõ hoặc đính chính tiền đề |
| Q0001–Q0020 | Xác thực nội dung bằng chứng và ID trên index khi endpoint truy cập được |

[Dữ liệu Batch 1](batch_01.json) · [Câu hỏi và đáp án](batch_01_review.md) · [Báo cáo xác thực, phân bổ DOI và danh sách coverage theo từng trích đoạn](batch_01_validation.json) · [Manifest lịch sử](../../../outputs/rag-final-three-models-20261216/manifest.json)
