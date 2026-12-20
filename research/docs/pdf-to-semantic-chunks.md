# Luồng xử lý từ PDF gốc đến semantic chunk

Pipeline xử lý từng bài báo qua hai giai đoạn. Phase 1 chuyển bố cục PDF thành các khối có cấu trúc. Phase 2 xét ranh giới ngữ nghĩa giữa các khối văn bản và ghi `semantic_chunks.json`, kèm thông tin để truy ngược từng đoạn về bài và trang nguồn.

## Sơ đồ end-to-end

```mermaid
flowchart TD
    PDF["PDF gốc"] --> ROTATE["Kiểm tra hướng chữ và chuẩn hóa trang xoay"]

    subgraph P1["Phase 1 · format-docling.py"]
        ROTATE --> DOCLING["Docling phân tích bố cục và cấu trúc bảng"]
        DOCLING --> BUILD["Duyệt DoclingDocument theo thứ tự đọc<br/>Tạo khối và gắn đường dẫn mục, trang nguồn"]
        BUILD --> STRUCT["structural_chunks.json"]
    end

    PDF --> METADATA["Đọc thông tin bài từ PDF<br/>Đối chiếu workbook nếu có"]
    METADATA --> META["metadata.json"]
    STRUCT -->|"SHA-256 của file"| META
    STRUCT --> READ
    META --> READ

    subgraph P2["Phase 2 · semantic_chunking.py"]
        READ["Kiểm tra SHA-256, document ID và chunk ID"] --> UNITS["Tạo các đơn vị văn bản để xét ranh giới"]
        UNITS --> EMBED["nomic-embed-text tạo embedding cho văn bản"]
        EMBED --> COSINE["Xét hai đơn vị kề nhau trong cùng mục<br/>Tính cosine và áp dụng quy tắc"]
        COSINE -->|"Cần xét thêm ngữ cảnh"| QWEN["qwen3:4b đề xuất KEEP, SPLIT hoặc MERGE"]
        COSINE -->|"Đủ điều kiện theo quy tắc"| GROUP["Giữ, tách hoặc gộp từ các lát cắt nguồn"]
        QWEN --> GROUP
        GROUP --> LINK["Gắn liên kết với bảng, hình và đoạn liên quan"]
        LINK --> CHECK["Tái dựng văn bản từ source_spans và kiểm tra độ phủ"]
        CHECK --> SEM["semantic_chunks.json"]
    end
```

## Các khái niệm

| Khái niệm | Ý nghĩa trong pipeline |
| --- | --- |
| **Lớp văn bản PDF** | Văn bản có thể trích từ PDF bằng bộ đọc. Phase 1 tắt OCR, nên trang chỉ chứa ảnh scan có thể thiếu văn bản trích xuất. |
| **Thứ tự đọc** | Thứ tự các khối nội dung trong `DoclingDocument`. Script dùng thứ tự này để tạo structural chunks và duy trì khi ghép ở Phase 2. |
| **Structural chunk** | Khối theo bố cục bài báo, gồm văn bản, bảng Markdown, chú thích hoặc công thức, cùng ID, đường dẫn đề mục và trang nguồn. |
| **Unit** | Lát cắt có vị trí bắt đầu và kết thúc trong một structural chunk. Một structural chunk có thể tạo ra nhiều unit để thử ranh giới. |
| **Embedding** | Vector số biểu diễn nội dung của một unit văn bản. Phase 2 dùng vector để so độ gần ngữ nghĩa giữa các unit kề nhau. |
| **Semantic chunk** | Đoạn đầu ra sau khi giữ một khối, tách một khối hoặc gộp các đoạn liền kề. Văn bản được lấy từ structural chunks. |
| **Source span** | Bộ ba `source_chunk_id`, `start`, `end`. Hai offset là chỉ số ký tự trong chuỗi Python, bắt đầu từ 0 và loại trừ vị trí `end`. |
| **Token** | Đơn vị đếm độ dài văn bản. Hai script dùng `tiktoken` với bộ mã `cl100k_base` để đếm token của chunk. |
| **SHA-256** | Dấu vân tay của nội dung file. Phase 2 đối chiếu hash của `structural_chunks.json` với hash đã ghi ở Phase 1 khi metadata có trường này. |

## Phase 1 — PDF thành structural chunks

Mã nguồn nằm trong [format-docling.py](../pipeline/format-docling.py).

| Hàm | Cách hoạt động |
| --- | --- |
| `main()` | Duyệt các file PDF trực tiếp trong thư mục đầu vào, tính hash và tạo ID tài liệu. `is_complete()` cho phép bỏ qua bài đã xử lý khi phiên bản schema, danh sách trang được chuẩn hóa và hash của PDF, workbook, structural chunks vẫn khớp metadata. |
| `sideways_pages()`, `normalized_pdf()` | PyMuPDF đọc hướng các dòng chữ. Script chỉ chọn trang để xoay khi hướng dọc chiếm ít nhất 85% và có từ 100 ký tự theo hướng đó. Khi cần xoay, script tạo bản PDF tạm để đưa vào Docling. |
| `converter_for()` | Cấu hình Docling phân tích bố cục và cấu trúc bảng với TableFormer ở chế độ `ACCURATE`, bật làm giàu công thức và tắt OCR. Ở chế độ `auto`, script thử CPU nếu chuyển đổi bằng CUDA không thành công. |
| `build_chunks()` | Duyệt `doc.iterate_items()`. Tiêu đề cập nhật `section_path`, còn các khối nội dung tạo chunk theo thứ tự đọc. Script bỏ header, footer và số trang lặp theo nhãn Docling, rồi ghi trang nguồn từ thông tin xuất xứ của khối. |
| `metadata_for()`, `write_article()` | Đọc metadata PDF và đối chiếu DOI hoặc tên file với workbook khi có. Ghi `structural_chunks.json` và `metadata.json` trong cùng thư mục tài liệu. |

`build_chunks()` duy trì một **ngăn xếp tiêu đề**. Khi gặp tiêu đề mới, hàm loại các tiêu đề đang mở có cùng cấp hoặc cấp sâu hơn, rồi thêm tiêu đề mới. Mỗi khối nội dung nhận đường dẫn mục hiện tại, chẳng hạn `3. Results > 3.6. Intestinal Microbiota`. Đường dẫn được lưu riêng trong `section_path` và được đặt ở đầu `text` khi có.

Bảng được xuất ra Markdown. Hàm `continuation_columns()` chỉ nối các phần bảng qua hai trang liên tiếp khi vị trí, cột và hàng tiêu đề đáp ứng các điều kiện trong code. Với hình, pipeline lưu phần chú thích trích được. Công thức có thể được lưu dưới dạng văn bản hoặc LaTeX. Khi nguồn trích xuất thiếu tin cậy, chunk công thức chứa thông báo kèm trang PDF để đối chiếu.

## Phase 2 — Structural chunks thành semantic chunks

Mã nguồn nằm trong [semantic_chunking.py](../pipeline/semantic_chunking.py). Hàm `process_document()` điều phối các bước dưới đây.

### 1. Kiểm tra nguồn và tạo unit

`read_source()` kiểm tra hash, xác nhận ID tài liệu và phát hiện chunk ID trùng. `build_units()` xét các khối `text` có phần thân dài hơn mức mặc định **240 token**. Hàm tìm vị trí xuống đoạn hoặc kết câu bằng biểu thức chính quy, bỏ qua điểm tách trong khối công thức hoặc code, đồng thời tránh một số dấu chấm thuộc chữ viết tắt. Văn bản có bảng Markdown và các chunk loại bảng, chú thích hoặc công thức được giữ thành khối ở bước này.

Mỗi unit lưu `start` và `end` để tham chiếu văn bản Phase 1. `body_start()` xác định vị trí sau tiền tố tiêu đề. Phần `body` dùng cho embedding và xét độ dài, còn `Unit.text` lấy đúng lát cắt nguồn theo hai offset.

### 2. Tạo embedding và tính cosine

`embed_units()` gửi phần thân của unit văn bản kèm tiền tố `clustering: ` đến model `nomic-embed-text` qua Ollama, mặc định **16 unit mỗi lô**. Hàm `cosine()` tính độ tương đồng bằng cách lấy tích vô hướng chia cho tích độ dài của hai vector.

```text
cosine(a, b) = Σ(aᵢ × bᵢ) / (‖a‖₂ × ‖b‖₂)
```

Giá trị nằm trong khoảng **−1 đến 1**. Điểm cao hơn nghĩa là hai vector có hướng gần nhau hơn trong không gian embedding. `choose_boundaries()` chỉ tính điểm cho các unit **kề nhau**, **cùng `section_path`** và có vector hợp lệ. Cặp nằm ở hai mục khác nhau mặc định giữ ranh giới hiện có.

### 3. Quyết định ranh giới

| Quyết định | Điều kiện và tác động |
| --- | --- |
| `SPLIT` | Quy tắc tự chọn khi cosine ≤ **0,50**, cả hai unit đủ dài và cặp có ít dấu hiệu phụ thuộc. Khi đóng gói, quyết định này có thể tách hai unit thuộc cùng structural chunk. |
| `MERGE` | Quy tắc tự chọn khi cosine ≥ **0,80**, cặp có ít dấu hiệu phụ thuộc và nằm trong ngân sách gộp. Nếu hai unit thuộc hai structural chunk khác nhau, nhánh tự động còn kiểm tra mục có tiêu đề, ít nhất một unit ngắn và hai trang nguồn cách nhau tối đa một trang. |
| `KEEP` | Giữ ranh giới của structural chunk. Hai unit của cùng một khối nguồn có thể được nối lại, còn hai khối nguồn khác nhau giữ riêng. |

Dấu hiệu phụ thuộc gồm số, ký hiệu như `±` và `%`, từ chỉ nhóm thí nghiệm như `control` hoặc `treatment`, và cách mở đầu phụ thuộc đoạn trước như `however` hoặc `as shown`. Các dấu hiệu này đưa cặp ra khỏi nhánh quyết định tự động đơn giản để xét thêm ngữ cảnh khi đủ điều kiện.

`chat_decision()` gửi hai unit chính, điểm cosine và tối đa một unit trước và sau thuộc cùng mục đến `qwen3:4b`. Model trả JSON gồm `left_id`, `right_id` và một trong ba quyết định. Script kiểm tra các ID và định dạng phản hồi trước khi dùng kết quả. Nếu context vượt ngân sách, lời gọi lỗi hoặc phản hồi sai định dạng, script giữ nguyên các khối nguồn liên quan. Nếu lỗi embedding do input quá dài, script thử chia lô nhỏ hơn và giữ khối nguồn khi một unit riêng lẻ vẫn vượt giới hạn.

### 4. Ghép, gắn liên kết và xác minh

1. `make_chunks()` gom unit theo quyết định và lấy lại văn bản bằng các offset nguồn. Dấu xuống dòng kép được chèn khi nối nội dung từ hai structural chunks khác nhau. Mặc định **600 token** là giới hạn mềm của thao tác **gộp**, vì vậy một khối nguồn được giữ nguyên vẫn có thể dài hơn.
2. `link_context()` nhận diện nhãn như `Table 2` hoặc `Fig. 1` và gắn tham chiếu khi tìm được đích duy nhất. Hàm cũng liên kết bảng và chú thích với đoạn văn kề bên nếu cùng mục và có trang giao nhau.
3. `validate_output()` đối chiếu thứ tự và độ phủ của `source_spans`, dựng lại văn bản và so với `text` của từng semantic chunk. Hàm cũng kiểm tra các ID liên kết cùng thuộc tài liệu. Sau khi kiểm tra đạt, `process_document()` ghi JSON qua file tạm rồi thay thế file đích.

## Đầu ra và ví dụ trong repo

Mỗi bài có ba file trong `outputs/docling/document_<id>/`.

```text
document_<id>/
├── metadata.json           Thông tin bài báo, nguồn metadata và hash
├── structural_chunks.json  Các khối theo bố cục PDF
└── semantic_chunks.json    Các khối theo ranh giới ngữ nghĩa và tham chiếu nguồn
```

Mỗi semantic chunk có `chunk_id`, `text`, `type`, `section_path`, `page_numbers`, `token_count`, `source_chunk_ids`, `source_spans` và các trường liên kết `related_chunk_ids`, `table_refs`, `figure_refs`. Có thể truy ngược bằng cách mở structural chunk theo `source_chunk_id`, lấy lát cắt `text[start:end]`, rồi dùng `source_pages` và `metadata.source_pdf` để tìm về trang PDF.

Bài cá da trơn châu Âu đang có trong repo đi từ **139 structural chunks** thành **53 semantic chunks**. Trong đó, `SEM_0002` gộp 5 khối nguồn `00002`–`00006` trên trang 1, tạo thành một đoạn **573 token**. [Structural chunks](../../outputs/docling/document_10_3390_life13061282_66b4defc341c/structural_chunks.json) · [Semantic chunks](../../outputs/docling/document_10_3390_life13061282_66b4defc341c/semantic_chunks.json)

Các span trong ví dụ vẫn tái dựng đúng văn bản. Tuy nhiên, file structural chunks trong workspace dùng xuống dòng LF, còn hash đã lưu khớp với bản CRLF. Vì Phase 2 kiểm tra hash trên byte, cần chạy lại Phase 1 trước khi tạo lại semantic chunks cho bài này.

## Chạy cho một bài

Từ thư mục gốc repo, trỏ `--input` của Phase 1 đến thư mục chứa một PDF. Sau khi chạy xong, thay `document_<id>` bằng tên thư mục đầu ra thực tế. Phase 2 cần Ollama đang chạy với `nomic-embed-text` và `qwen3:4b` đã cài. [Hướng dẫn môi trường](../README.md)

```powershell
python research/pipeline/format-docling.py --input "D:/duong-dan/thu-muc-chua-pdf"
python research/pipeline/semantic_chunking.py --input "outputs/docling/document_<id>"
```

Sau khi có `semantic_chunks.json`, bước nạp PostgreSQL dùng embedding riêng phục vụ truy hồi RAG. Embedding `nomic-embed-text` trong sơ đồ phục vụ quyết định ranh giới và chỉ được dùng trong quá trình tạo chunk. [Luồng nạp semantic chunks](../README.md#nạp-semantic-chunks-vào-postgresql)
