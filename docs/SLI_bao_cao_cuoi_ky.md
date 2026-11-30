# Stock Liquidity Intelligence – Báo cáo đồ án cuối kỳ


BÁO CÁO ĐỒ ÁN CUỐI KỲ


# STOCK LIQUIDITY
INTELLIGENCE


Dashboard nghiên cứu thanh khoản cổ phiếu Việt Nam


|Thông tin|Nội dung|
|---|---|

|Sinh viên|[Bổ sung họ tên]|

|Mã sinh viên / Lớp|[Bổ sung]|

|Giảng viên hướng dẫn|[Bổ sung]|

|Ngày chốt số liệu|25/11/2026|

|Ngày cập nhật mô tả sản phẩm|30/11/2026|

|Nền tảng|Ứng dụng web cục bộ: FastAPI + Streamlit|


Tài liệu làm việc – cần rà soát thông tin cá nhân và xác nhận yêu cầu nguồn dữ liệu trước khi nộp.


## Mục lục

- 1. Tóm tắt điều hành
- 2. Vấn đề và nhu cầu người dùng
- 3. Thiết kế sản phẩm
- 4. Dữ liệu SSI API
- 5. Phương pháp tài chính và phân tích
- 6. Triển khai sản phẩm
- 7. Kiểm thử và kết quả
- 8. Hạn chế và sử dụng có trách nhiệm
- 9. Hướng phát triển
- 10. Kết luận
- Tài liệu tham khảo
- Phụ lục: quy trình tái lập và ảnh demo
- Đề cương chi tiết

## Đề cương chi tiết

Khung dưới đây nêu rõ nội dung cần trình bày và bằng chứng nên gắn vào từng chương. Chỉ đưa số liệu/kết quả đã có nguồn; mục chưa có dữ liệu phải ghi là chưa thực hiện hoặc chờ bổ sung.

### 1. Tóm tắt điều hành

- Mục tiêu, người dùng, phạm vi sản phẩm và ranh giới không khuyến nghị/không đặt lệnh.
- Nguồn dữ liệu, thời điểm chốt số liệu, quy mô và độ phủ; nêu rõ đâu là số liệu đã xác minh.
- Kết quả triển khai, kiểm thử và kiểm chứng chính; kết luận ngắn cùng các vấn đề còn mở.

### 2. Vấn đề và yêu cầu

- Bối cảnh thanh khoản và khoảng trống mà dashboard muốn hỗ trợ quan sát.
- Nhóm người dùng, công việc cần hoàn thành và luồng sử dụng điển hình.
- Yêu cầu chức năng, phi chức năng, phạm vi làm/không làm và tiêu chí chấp nhận.

### 3. Phân tích và thiết kế hệ thống

- Use case và sơ đồ điều hướng giữa Tổng quan, Danh mục, Chi tiết, Xếp hạng, Cảnh báo, Dữ liệu & phương pháp, Giới thiệu.
- Sơ đồ thành phần và trách nhiệm của nguồn dữ liệu, collector, writer, cơ sở dữ liệu, dịch vụ phân tích, API và giao diện.
- Luồng tuần tự cho quote/trade realtime và luồng đồng bộ OHLC; nêu retry, spool, lỗi và điểm quan sát vận hành.
- Mô hình dữ liệu, quan hệ bảng, khóa/chỉ mục chính và các quyết định kiến trúc cùng đánh đổi.

### 4. Nguồn dữ liệu và quản trị chất lượng

- Nguồn/API, trường sử dụng, tần suất, điều kiện truy cập và vai trò từng luồng.
- Ánh xạ schema, chuẩn hóa mã/giá/thời gian, múi giờ, loại trùng, loại lỗi và xử lý bản tin đến muộn.
- Bảng lưu trữ, chính sách lưu, độ phủ theo ngày/sàn/mã, dữ liệu thiếu và cách hiển thị trạng thái.
- Đối chiếu yêu cầu NEO API với nguồn SSI; ghi trạng thái xác nhận của giảng viên hoặc việc cần xử lý.

### 5. Phương pháp và công thức

- Định nghĩa biến, đơn vị, công thức spread, midpoint, độ sâu, mất cân bằng và giá trị giao dịch.
- Điều kiện mẫu hợp lệ, cửa sổ tính, cách gộp theo mã/phiên và quy tắc xếp hạng.
- Baseline, quantile, ngưỡng, số phiên tối thiểu, cooldown và logic phát cảnh báo.
- Mô phỏng đi bộ sổ lệnh: đầu vào, thuật toán, đầu ra, giả định và trường hợp không đủ độ sâu.
- Ví dụ tính có nhãn “ví dụ minh họa” hoặc dùng một bản ghi thật có mã, thời điểm và nguồn rõ ràng.

### 6. Hiện thực và hướng dẫn sử dụng

- Cấu trúc mã, môi trường chạy, cấu hình an toàn và cách khởi động theo README.
- Mô tả từng trang: mục đích, bộ lọc, thành phần hiển thị, thao tác và trạng thái dữ liệu.
- Quy trình demo từ chọn mã đến đọc chỉ số; nêu đầu vào, bước thực hiện và kết quả cần quan sát.
- Xử lý lỗi, hiệu năng trình duyệt/API, quyền riêng tư và nội dung không được đưa vào repository.

### 7. Kiểm thử, kết quả và đánh giá

- Kế hoạch kiểm thử: unit, tích hợp API, parser/collector, dữ liệu biên, giao diện và tái lập.
- Ma trận test case: mục tiêu, tiền điều kiện, dữ liệu vào, kết quả mong đợi, kết quả thực tế và trạng thái.
- Kết quả độ phủ dữ liệu, chất lượng, test và replay; ghi phiên bản source, ngày chạy, môi trường và phạm vi mẫu.
- Phân tích kết quả so với câu hỏi/tiêu chí; tách rõ điều đã chứng minh với điều chưa thể kết luận.

### 8. Hạn chế, an toàn và trách nhiệm

- Hạn chế nguồn, độ phủ, độ trễ, baseline, snapshot sổ lệnh và mô phỏng.
- Rủi ro diễn giải, cách trình bày cảnh báo/thiếu dữ liệu và các biện pháp giảm hiểu nhầm.
- Bảo mật credential, dữ liệu cá nhân, quyền sử dụng dữ liệu và tuyên bố học thuật.

### 9. Hướng phát triển

- Xếp ưu tiên theo mức cần thiết, phụ thuộc, chi phí và rủi ro.
- Mục tiêu đo được cho từng hạng mục; không trình bày kế hoạch như tính năng đã hoàn thành.
- Kế hoạch dữ liệu đủ phiên, kiểm định ngoài mẫu, tối ưu hiệu năng và triển khai nhiều người dùng.

### 10. Kết luận

- Đối chiếu kết quả thực hiện với mục tiêu và yêu cầu ban đầu.
- Tóm tắt đóng góp kỹ thuật/phân tích, bằng chứng hỗ trợ và giới hạn của kết luận.
- Liệt kê việc bắt buộc hoàn tất trước khi nộp và điều kiện để tiếp tục nghiên cứu.

### Phụ lục đề xuất

- Từ điển biến và đơn vị; sơ đồ kiến trúc/luồng dữ liệu; danh mục endpoint và bảng dữ liệu.
- Ma trận kiểm thử, lệnh tái lập, checklist vận hành và ảnh chụp giao diện thật có chú thích.
- Tài liệu tham khảo theo một chuẩn thống nhất; thông tin sinh viên/giảng viên do người làm xác nhận.


Phạm vi bằng chứng: mô tả sản phẩm và giao diện được cập nhật theo mã nguồn ngày 30/11/2026; số liệu định lượng, kết quả kiểm thử và phân tích hồi cứu vẫn chốt tại 25/11/2026. Lượt cập nhật này không chạy lại kiểm thử hoặc đồng bộ dữ liệu. Ảnh giao diện và thông tin cá nhân còn chờ chủ dự án bổ sung. Kết quả kiểm thử không phải bằng chứng dự báo lợi nhuận.


## 1. Tóm tắt điều hành


Stock Liquidity Intelligence (SLI) là dashboard nghiên cứu cấu trúc và thanh khoản cổ phiếu niêm yết Việt Nam. Sản phẩm dành cho người cần quan sát spread, độ sâu sổ lệnh, hoạt động khớp lệnh, độ rộng thị trường và mức độ đủ dữ liệu trước khi tự đánh giá thị trường. SLI không gửi lệnh, không đưa khuyến nghị mua/bán và không dự báo lợi nhuận.


Luồng dữ liệu hiện thực hóa chuỗi SSI API → thu thập → chuẩn hóa/lưu SQLite → chỉ báo tài chính → xếp hạng/cảnh báo/mô phỏng → giao diện. SSI FastConnect WebSocket cung cấp quote/sổ lệnh và TradeMessage trong phiên; SSI Market Data REST cung cấp OHLC ngày. Dữ liệu được gắn thời điểm, mã, sàn và trạng thái chất lượng. Các chỉ số được trả về cùng cờ độ phủ hoặc trạng thái không đủ dữ liệu để tránh biến khoảng trống thành quan sát giả.


Tại ngày chốt, kho có bar 1 phút trên 15 ngày giao dịch khác nhau (04/11–25/11/2026). OHLC lưu từ 2010 đến 23/11/2026 trên hợp nhất 1.585 ngày giao dịch; độ phủ mã trong từng ngày không đầy đủ. Kiểm tra hồi cứu ngưỡng thanh khoản có 19 ngày đánh giá đạt điều kiện độ phủ tối thiểu, trong đó 1/19 ngày vượt ngưỡng P95 xây từ 20 phiên trước (5,3%). Đây là kiểm tra hợp lý sơ bộ về tần suất đuôi, không phải kiểm định dự báo hay hiệu quả đầu tư.


Bộ test tự động gần nhất được ghi nhận trước thay đổi baseline: 69 test đạt, 4 cảnh báo framework, thời gian 10,03 giây. Con số này không phải kết quả kiểm thử cho cấu hình hiện hành. Test xác nhận quy tắc tính và hành vi mã nguồn, không chứng minh xếp hạng/cảnh báo tạo lợi nhuận hoặc mô phỏng khớp đúng thị trường thực. Cấu hình hiện hành dùng baseline tối đa 10 phiên nhưng chưa có đánh giá precision/recall ngoài mẫu; dữ liệu có độ phủ lịch sử không đồng đều. Hai điểm phải công khai trước khi nộp: đề bài gọi nguồn là NEO API trong khi SLI đang dùng SSI; và cần xác nhận độ phủ đủ cho baseline mới theo từng mã/pha.


## 2. Vấn đề và nhu cầu người dùng


### 2.1 Bối cảnh


Giá khớp cuối cùng riêng lẻ không cho biết chi phí giao dịch có thể phát sinh khi mua hoặc bán. Hai mã có mức giá tương tự có thể khác nhau đáng kể về chênh lệch bid–ask, lượng chờ ở các mức giá, số mã có dữ liệu mới, và giá trị giao dịch trong phiên. Người dùng cần xem các khía cạnh này trong cùng một công cụ, đồng thời phân biệt dữ liệu hiện tại với dữ liệu lịch sử đã lưu.


### 2.2 Người dùng và công việc cần hỗ trợ


Đối tượng sử dụng chính là nhà đầu tư hoặc người học phân tích vi cấu trúc thị trường, sử dụng dữ liệu công khai SSI để khảo sát điều kiện thanh khoản. Các công việc mục tiêu: (i) xem nhanh trạng thái thị trường và độ phủ dữ liệu; (ii) so sánh spread/độ sâu giữa mã; (iii) tìm dấu hiệu thanh khoản khác thường so với lịch sử; (iv) ước tính tĩnh giá trị và trượt giá khi đi qua các mức sổ lệnh đang hiển thị; (v) kiểm tra nguồn, thời điểm và giới hạn trước khi diễn giải.


### 2.3 Giá trị và ranh giới


Giá trị bổ sung của SLI là phép chuẩn hóa và phân tích các trường dữ liệu thành chỉ tiêu so sánh, danh sách xếp hạng, cờ cảnh báo và mô phỏng tĩnh. Đây là hỗ trợ quan sát, không thay thế quyết định, tư vấn tài chính, dữ liệu toàn bộ sổ lệnh, hay mô hình thực thi. Dữ liệu SSI hiển thị có thể trễ, thiếu mã hoặc thiếu phút; hệ thống phải cho thấy thời điểm nhận/lưu gần nhất và không được gọi trạng thái kết nối là bằng chứng dữ liệu vừa được ghi.


## 3. Thiết kế sản phẩm


### 3.1 Kiến trúc và trách nhiệm từng lớp


|Lớp|Thành phần / trách nhiệm|
|---|---|

|Nguồn|SSI FastConnect WebSocket: quote, bid/ask và giao dịch khớp; SSI Market Data REST: OHLC ngày.|

|Thu thập|Collector đăng ký luồng, nhận thông điệp, reconnect, kiểm tra trạng thái; worker riêng đồng bộ OHLC sau phiên.|

|Chuẩn hóa / lưu|Chuẩn hóa mã và thời điểm về Asia/Ho_Chi_Minh; kiểm tra kiểu, giá trị, trùng và trạng thái; SQLite lưu observation, trade_ticks, bars_1m, historical_prices.|

|Logic tài chính|Tính spread, độ sâu, mất cân bằng, giá trị khớp; xây bar phút và baseline.|

|Phân tích|Xếp hạng theo spread/độ sâu; cờ bất thường theo baseline; mô phỏng đi bộ sổ lệnh trên snapshot.|

|Giao diện|FastAPI cung cấp API; Streamlit phục vụ dashboard và trạng thái dữ liệu.|

|Người dùng|Quan sát, lọc mã/thời gian, xem giải thích và tự đánh giá; không gửi lệnh.|


Bảng 1. Sơ đồ chức năng kiến trúc; sơ đồ SVG đầy đủ được duy trì tại docs/images/project-architecture.svg.


### 3.2 Phân luồng sản phẩm


Ba khu vực Tổng quan, Xếp hạng và Bản đồ thanh khoản được ưu tiên cho trạng thái thị trường trong phiên theo thiết kế sản phẩm; các biểu đồ còn lại lấy phiên lịch sử đã hoàn tất hoặc OHLC theo yêu cầu. Điều này nhằm giảm tải truy vấn và giúp người dùng không nhầm bar chưa hoàn tất với dữ liệu lịch sử. SLI tách luồng OHLC ngày khỏi dữ liệu sổ lệnh: OHLC mô tả bối cảnh giá/khối lượng, không thay thế quote hoặc sổ lệnh.


### 3.3 Công nghệ và lý do


Python xử lý dữ liệu và chỉ báo; FastAPI cung cấp lớp API; Streamlit làm nền tảng giao diện; SQLite giữ dữ liệu cục bộ và dễ tái lập trong phạm vi đồ án. Tệp dữ liệu runtime và khóa SSI không nằm trong cấu hình mẫu công khai. README có hướng dẫn Windows, cấu hình, các cổng dịch vụ, cấu trúc bảng, giới hạn và lệnh kiểm tra. Kiến trúc phù hợp demo đơn máy, nhưng SQLite và tiến trình collector/worker cần vận hành có kiểm soát khi dung lượng lớn hoặc có nhiều bên ghi.


Một vòng xử lý trong phiên bắt đầu khi collector nhận message, chuẩn hóa trường thời gian và giá, kiểm tra tính hợp lệ, sau đó ghi observation hoặc trade tick. Dữ liệu quote hợp lệ được tổng hợp thành bar phút; lớp phân tích lấy các bar/snapshot đủ điều kiện để tính chỉ báo. API trả về giá trị cùng đơn vị, mã/sàn, thời điểm và trạng thái chất lượng. Giao diện không tự suy diễn phần thiếu thành số liệu thật. Với OHLC ngày, worker riêng lấy dữ liệu lịch sử và lưu theo mã/ngày; biểu đồ lịch sử đọc từ kho đó thay vì yêu cầu collector tạo lại.


Tách rõ các luồng còn giúp xác định nơi cần kiểm tra khi có sự cố: không nhận message là vấn đề kết nối/subscription; có nhận nhưng không lưu là vấn đề queue/writer/database; có bar nhưng biểu đồ rỗng là vấn đề endpoint, bộ lọc hoặc điều kiện đủ mẫu; có OHLC nhưng thiếu mã là độ phủ nguồn. Trang trạng thái và log vận hành cung cấp bằng chứng chẩn đoán, còn thông báo giao diện cần phân biệt “đã kết nối” với “đã ghi dữ liệu mới”.


## 4. Dữ liệu SSI API


### 4.1 Nguồn, trường và tần suất


|Nguồn|Trường sử dụng|Tần suất / vai trò|
|---|---|---|

|FastConnect WebSocket – quote|Mã, sàn, bid/ask nhiều mức, giá/khối lượng, dấu thời gian và trạng thái bản tin.|Đẩy theo sự kiện trong phiên; lưu snapshot/quan sát để phân tích sổ lệnh.|

|FastConnect WebSocket – TradeMessage|Mã, giá khớp, khối lượng, thời điểm giao dịch.|Đẩy theo sự kiện; tổng hợp diễn biến khớp lệnh và bar phút.|

|Market Data REST – OHLC ngày|Open, high, low, close, volume và ngày giao dịch.|Đồng bộ theo yêu cầu/worker sau phiên; bối cảnh và baseline theo ngày.|

|Danh mục mã / metadata|Mã, sàn, tên, loại chứng khoán.|Dữ liệu tham chiếu dùng lọc và hiển thị.|


### 4.2 Làm sạch, lưu trữ và thời gian


Bản tin đi qua ánh xạ schema, chuẩn hóa số, mã và timestamp; kiểm tra giá không dương, khối lượng sai, giá bid/ask chéo, lệch bước giá, snapshot một phía, giai đoạn phiên và thông điệp đến muộn. Trạng thái lỗi/thiếu được giữ dưới dạng cờ hoặc loại khỏi phép tính tùy chỉ báo. Chống trùng được triển khai bằng hash payload ở đường lưu tương ứng. Thời gian hiển thị và lịch phiên sử dụng Asia/Ho_Chi_Minh (UTC+7); khi nguồn thiếu thời điểm chuẩn, đây là giới hạn dữ liệu chứ không phải timestamp quan sát được.


SQLite chính lưu dữ liệu chuẩn hóa phục vụ API; kho theo ngày giữ dữ liệu thô/nguồn lưu trữ theo cấu hình hiện tại. Schema quan trọng gồm observations, trade_ticks, bars_1m, historical_prices, metadata và các bảng trạng thái/cảnh báo/danh mục. OHLC REST không khôi phục lịch sử từng lệnh khớp. Vì vậy lịch sử trade/bid-ask bắt đầu từ thời điểm collector có dữ liệu, còn lịch sử OHLC dài hơn nhưng độ phủ theo mã không đồng nhất.


|Tình huống dữ liệu|Cách ứng xử trong sản phẩm|Điểm cần kiểm tra|
|---|---|---|

|Thiếu bid hoặc ask|Không tính spread; đánh dấu snapshot một phía/không đủ điều kiện.|Cờ chất lượng và tỷ lệ mã đủ quote.|

|Giá ask thấp hơn bid / sai bước giá|Đánh dấu bất thường; loại khỏi các thống kê cần quote hợp lệ.|Số lượng loại theo lý do, không gộp vào mẫu hợp lệ.|

|Thông điệp trùng|Dùng dấu vân tay/hash ở đường lưu phù hợp để hạn chế ghi lặp.|Đối soát nhận, trùng, lưu và lỗi.|

|Bản tin đến muộn / collector mất kết nối|Giữ timestamp nguồn/nhận khi có; thể hiện tuổi dữ liệu và trạng thái stale/disconnected.|Không coi WebSocket connected là bằng chứng ghi mới.|

|OHLC thiếu mã/ngày|Giữ ô thiếu và báo độ phủ; không tự tạo OHLC giả.|Đối chiếu số mã với danh mục ngày tương ứng.|


Bảng 2. Các lớp xử lý lỗi dữ liệu và cơ chế tránh diễn giải quá mức.


### 4.3 Đối chiếu yêu cầu nguồn NEO


Yêu cầu được cung cấp gọi cụ thể “Dữ liệu NEO API”, còn mã và dữ liệu sản phẩm hiện dùng SSI FastConnect/SSI Market Data. Đây là khác biệt nguồn dữ liệu có thể ảnh hưởng tiêu chí chấm; báo cáo không gộp SSI thành NEO và không tuyên bố đã được miễn yêu cầu. Trước khi nộp, cần có xác nhận bằng văn bản của giảng viên rằng SSI được chấp nhận thay thế; nếu không, cần chuyển nguồn hoặc điều chỉnh phạm vi theo hướng dẫn môn học. Không đưa credential vào báo cáo, video hoặc repository.


## 5. Phương pháp tài chính và phân tích


### 5.1 Spread và điểm giữa


Với giá bán tốt nhất a₁ và giá mua tốt nhất b₁, điểm giữa m=(a₁+b₁)/2. Spread tuyệt đối là a₁−b₁; spread tương đối theo điểm cơ bản là 10.000×(a₁−b₁)/m. Spread lớn hơn thể hiện khoảng cách báo giá lớn hơn so với giá tham chiếu giữa, thường làm tăng chi phí tức thời khi thực hiện theo giá chờ đối ứng. Chỉ số không bao gồm phí, tác động thị trường, thanh khoản ẩn hoặc đảm bảo khớp. Cơ sở kinh tế của bid–ask spread được thảo luận trong Glosten và Milgrom [2]; đây là nền tảng diễn giải, không phải kiểm định riêng cho cổ phiếu SSI.


### 5.2 Độ sâu và mất cân bằng


Độ sâu top 3 được tính riêng cho ba mức bid và ask: tổng khối lượng và tổng giá trị giá×khối lượng; tổng độ sâu hiển thị là hai phía cộng lại. Mất cân bằng khối lượng Iq=(Qb−Qa)/(Qb+Qa), với Qb/Qa là tổng khối lượng mua/bán được hiển thị; tương tự tính mất cân bằng giá trị từ giá trị độ sâu. Giá trị gần +1 nghĩa là phía mua hiển thị lớn hơn, gần −1 là phía bán lớn hơn. Đây chỉ là trạng thái sổ lệnh tại snapshot, không phải Order Flow Imbalance (OFI), không đồng nghĩa dòng tiền đã khớp và không phải dự báo hướng giá. Nghiên cứu Cont, Kukanov và Stoikov [1] liên hệ OFI với biến động giá ngắn hạn; vì định nghĩa và dữ liệu khác nhau, nghiên cứu đó chỉ tạo động cơ học thuật, không xác nhận chỉ số Iq của SLI.


### 5.3 Xếp hạng thanh khoản


Các mã được sàng lọc theo số bar/quote hợp lệ trong cửa sổ. Xếp hạng spread thấp dùng trung vị spread của mã; xếp hạng độ sâu cao dùng trung vị độ sâu. So sánh trung vị giảm ảnh hưởng của một snapshot ngoại lệ so với trung bình, nhưng không loại bỏ thiên lệch do thiếu quan sát. Hệ thống loại trường hợp thiếu bar tối thiểu và hiển thị số mã/độ phủ; “top” là thứ tự theo chỉ tiêu đã chọn, không phải danh sách mua/bán hoặc chất lượng doanh nghiệp.


### 5.4 Baseline và ngưỡng


Baseline theo mã/sàn/pha so sánh với các phiên trước và loại phiên hiện tại. Cấu hình hiện hành dùng tối đa 10 phiên hoàn tất gần nhất, yêu cầu đủ 10 phiên riêng biệt và tối thiểu 120 bar hợp lệ; ngưỡng 120 bar là số quan sát, không phải số phiên. Quantile dùng nội suy tuyến tính Type 7 (Hyndman–Fan [3]). Mã áp dụng phân vị cho spread/độ sâu, turnover và cờ imbalance có điều kiện nhiều bar cùng cooldown. P95/P90 và cửa sổ 10 phiên là quy ước vận hành, chưa được tối ưu hay xác nhận hiệu quả ngoài mẫu; dữ liệu vẫn có độ phủ không đồng đều theo mã/phiên.


|Quy tắc đang có trong mã|Ý nghĩa vận hành|Tình trạng kiểm chứng|
|---|---|---|

|Spread ở phân vị cao; độ sâu ở phân vị thấp của baseline cùng mã.|Đánh dấu điều kiện quote kém hơn phân bố lịch sử của chính mã.|Có logic/test công thức; baseline đủ dài chưa đạt vì mới có 15 phiên bar.|

|Giá trị giao dịch vượt P95 của các phiên trước trong cửa sổ 20 phiên.|Sàng lọc phiên có turnover cao bất thường tương đối với chính lịch sử gần.|Replay 19 phiên đạt coverage cho tần suất vượt ngưỡng; chưa đánh giá chất lượng tín hiệu.|

|Queue imbalance cực trị theo P90 baseline 10 phiên, 3 bar liên tiếp và cooldown 15 phút.|Giảm cảnh báo đơn lẻ/noisy; không diễn giải như dự báo biến động giá.|Cấu hình 10 phiên chưa có đánh giá precision/recall ngoài mẫu; cần kiểm chứng theo mã và độ phủ.|


Bảng 3. Ngưỡng là quy ước sàng lọc có thể giải thích; chưa kết luận là tối ưu.


### 5.5 Cách diễn giải từng kết quả


Spread thấp có thể hàm ý chi phí tức thời nhỏ hơn nếu quote mới và đủ hai phía. Độ sâu chỉ là lượng đang niêm yết, không bảo đảm còn đó khi giao dịch. Imbalance mô tả chênh lệch lượng hiển thị, không phải dòng tiền đã khớp; turnover cao cũng không mặc định là tốt hay xấu. Thứ hạng phụ thuộc tập mã và độ phủ, không biểu thị an toàn hoặc lợi suất kỳ vọng.


### 5.6 Thanh khoản và mô phỏng tĩnh


Thanh khoản lũy kế là tổng giá×khối lượng TradeMessage trong phiên, so với phiên trước cùng thời điểm; cờ tăng bất thường dùng phân vị các phiên tham chiếu hợp lệ. Mô phỏng đi bộ sổ lệnh tiêu thụ tối đa ba mức đang hiển thị để ước tính giá trị khớp, VWAP và trượt giá so với midpoint theo bps. Đây là phép tính tĩnh, giả định lượng hiển thị còn sẵn; bỏ qua hàng đợi, lệnh hủy/ẩn, phí, độ trễ và tác động thị trường.


## 6. Triển khai sản phẩm


Người dùng mở giao diện cục bộ qua launcher Streamlit; ứng dụng khởi chạy API FastAPI cùng giao diện. Các trang chính: Tổng quan; Danh mục của tôi; Chi tiết cổ phiếu; Xếp hạng; Cảnh báo; Dữ liệu & phương pháp; Giới thiệu về dự án. Bộ lọc theo sàn, mã và thời gian tùy biểu đồ. Ba khối trong phiên được thiết kế là độ rộng thị trường, xếp hạng và thanh khoản thị trường; các biểu đồ còn lại dùng dữ liệu lịch sử/phiên đã hoàn tất, còn OHLC lịch sử được tải riêng khi người dùng yêu cầu.


|Khu vực|Người dùng nhận được|
|---|---|

|Tổng quan|KPI spread/độ sâu/độ phủ; độ rộng, xếp hạng và thanh khoản; nhãn nguồn, thời điểm, phiên và trạng thái dữ liệu. Màu tăng/giảm và biểu đồ mua/bán được phân biệt rõ trên nền tối.|

|Danh mục / Chi tiết|Theo dõi mã, giá OHLC gần nhất, spread, độ sâu, lịch sử lưu được và mô phỏng sổ lệnh. Chi tiết được chia thành tab; bộ lọc thời gian dùng chung cho biểu đồ spread và độ sâu.|

|Xếp hạng / Cảnh báo|Danh sách sàng lọc theo cửa sổ và cảnh báo kèm tiêu chí/độ đủ dữ liệu.|

|Dữ liệu & phương pháp|Nguồn, công thức, ngưỡng, trạng thái collector, timestamp, độ phủ theo phiên, chất lượng và giới hạn diễn giải.|

|Giới thiệu về dự án|Mục tiêu, cách sử dụng, các chiều thanh khoản, kiểm chứng, giới hạn và liên hệ; chỉ trình bày số liệu có nguồn.|


### 6.1 Giao diện và tương tác cập nhật ngày 30/11/2026


Giao diện các trang được đồng bộ theo nền xanh đậm, thẻ bán trong suốt, viền mảnh và chữ sáng để tăng khả năng đọc. Nút thao tác chính dùng màu xanh nổi bật; trạng thái tăng và giảm dùng màu xanh lá và đỏ có độ tương phản cao. Nhãn ngoài phiên được phân biệt với trạng thái dữ liệu cũ để người dùng đọc bối cảnh trước khi diễn giải biểu đồ.


Trang Chi tiết cổ phiếu gom nội dung vào các nhóm Tổng quan, Biểu đồ thanh khoản, Sổ lệnh & mô phỏng, và Lịch sử & cảnh báo để giảm việc cuộn qua lại. Bộ chọn phiên/khoảng thời gian đặt ở phần biểu đồ và áp dụng đồng thời cho chuỗi spread và chuỗi độ sâu. Khối lượng mua/bán dùng màu sáng hơn để phân biệt hai phía. Ở trang Tổng quan, nhãn “Tất cả mã” dư thừa được bỏ khỏi cụm điều khiển; cột thay đổi làm rõ hướng tăng hoặc giảm bằng màu.


Trang Giới thiệu về dự án thay tab Khác, cung cấp nội dung giới thiệu, cách sử dụng, giải thích các chiều thanh khoản, kiểm chứng, giới hạn và liên hệ. Phần hành trình dự án được bỏ khi không có mốc đã xác minh. Các con số minh họa không được trình bày như thống kê thật; chỉ tiêu vận hành phải gắn với API hoặc trạng thái dữ liệu có nguồn. Ảnh màn hình cần được chụp lại từ phiên bản hiện tại trước khi nộp.


Khối liên hệ thắc mắc được căn giữa và nêu người tạo web là Nguyễn Hoàng Gia Việt Hưng, email nguynhoanggiaviethung@gmail.com và hồ sơ LinkedIn: https://www.linkedin.com/in/ho%C3%A0ng-gia-vi%E1%BB%87t-h%C6%B0ng-nguy%E1%BB%85n-b02021389/.


### Quy trình demo có thể tái hiện


|Bước|Thao tác / đầu vào|Kết quả cần chỉ ra|
|---|---|---|

|1. Nạp dữ liệu|Mở trạng thái collector hoặc dùng dữ liệu SSI đã lưu; ghi rõ ngày, sàn và mã.|Thời điểm nhận/lưu gần nhất, trạng thái kết nối và nguồn.|

|2. Kiểm tra chất lượng|Chọn mã/cửa sổ; xem số bar hoặc quote đủ điều kiện và cờ thiếu.|Người chấm thấy dữ liệu thiếu được báo, không được bù thành giá giả.|

|3. Tính chỉ tiêu|Mở trang chi tiết/xếp hạng để quan sát spread, depth và imbalance.|Đơn vị, công thức, sample size và điều kiện loại được giải thích.|

|4. Diễn giải|So sánh với baseline hoặc chạy mô phỏng tĩnh trên snapshot.|Kết quả kèm giả định và giới hạn; không có lệnh hay khuyến nghị.|


### Ảnh demo cần người làm bổ sung


> [CHÈN ẢNH 1 – Tổng quan: chụp thanh trạng thái dữ liệu, KPI và 3 khối theo dõi trong phiên. Che mã tài khoản/đường dẫn cá nhân nếu xuất hiện.]


> [CHÈN ẢNH 2 – Xếp hạng hoặc Chi tiết mã: thể hiện đầu vào, phép tính/điều kiện đủ mẫu và kết quả.]


> [CHÈN ẢNH 3 – Dữ liệu & phương pháp hoặc trạng thái lỗi: thể hiện timestamp, độ phủ, thông báo stale/disconnected và giới hạn.]


Hình 1–3. Vị trí chờ ảnh chụp màn hình do sinh viên tự bổ sung; bản báo cáo này không dùng ảnh giả lập.


## 7. Kiểm thử và kết quả


### 7.1 Kiểm thử phần mềm


|Bằng chứng|Kết quả|Diễn giải|
|---|---|---|

|Pytest gần nhất trên source hiện tại|69 passed; 4 warnings; 10,03 giây.|Các test kiểm tra công thức, quy tắc, parser, xử lý dữ liệu và API theo fixture. Cảnh báo là API lifecycle on_event deprecated.|

|Độ phủ lịch sử bar|15 ngày giao dịch có bars_1m, 04–25/11/2026.|Ngày/sàn/mã có độ phủ khác nhau; không đồng nghĩa đủ mọi phút hoặc mọi mã.|

|OHLC lịch sử|1.585 ngày giao dịch hợp nhất, 09/04/2010–23/11/2026; danh mục 1.521 mã.|Độ phủ phiên gần nhất chỉ 445/1.521 mã ở 23/11; không dùng như toàn bộ thị trường đầy đủ.|

|Kiểm tra đuôi thanh khoản|19 phiên hợp lệ; P95 vượt 1/19 (5,3%), P90 vượt 2/19 (10,5%).|Replay chỉ dùng ngày có ít nhất 50% độ phủ; 19 ngày đạt điều kiện có 845–947/1.521 mã (56–62%). Đây là sanity check, mẫu ngắn.|


### 7.2 Kiểm chứng phương pháp


Kiểm tra hồi cứu về thanh khoản dùng chỉ dữ liệu trước ngày đánh giá để xây ngưỡng P95 trên 20 phiên, tránh lấy chính phiên hiện tại vào baseline. Trong 19 ngày đánh giá có độ phủ catalog OHLC tối thiểu 50%, tỷ lệ vượt 1/19 gần với tần suất đuôi danh nghĩa 5%; P90 vượt 2/19. Kết quả cho thấy cách tính quantile hoạt động theo định nghĩa trên mẫu đang có. Nhưng 19 phiên là mẫu nhỏ, dữ liệu theo mã thiếu không ngẫu nhiên, OHLC là dữ liệu ngày chứ không phải sổ lệnh; do đó kết quả không chứng minh sức dự báo hay độ chính xác cảnh báo trên tương lai.


Bộ test 69/69 xác nhận triển khai khớp với công thức đã viết trên bộ test. Không có đánh giá lợi ích giao dịch, PnL, tỷ lệ cảnh báo đúng, precision/recall ngoài mẫu hoặc so sánh với benchmark nhà đầu tư. Các ngưỡng mất cân bằng và cảnh báo cần kiểm định riêng trên lịch sử đủ dài; báo cáo không gọi đây là mô hình đã được xác nhận hiệu quả.


### 7.3 Tái lập


Quy trình: cài dependencies theo README/requirements.lock; điền credential SSI cục bộ trong .env; chạy launcher theo README; xem /api/status và trang Dữ liệu & phương pháp; dùng database có sẵn hoặc đồng bộ dữ liệu; chạy `python -m pytest -q -p no:cacheprovider`. Bộ dữ liệu SQLite runtime không được đính kèm vì kích thước và chính sách dữ liệu; để người chấm tái lập biểu đồ, cần cung cấp bản dữ liệu mẫu đã làm sạch, được phép chia sẻ, hoặc bản ghi demo có nguồn/ngày/phạm vi. Không gửi khóa API trong báo cáo.


### 7.4 Thiết kế kiểm chứng tiếp theo


Để kiểm tra cảnh báo một cách có ý nghĩa, cần khóa trước câu hỏi nghiên cứu và nhãn kết quả: chẳng hạn liệu cờ spread stress có liên hệ với spread/độ sâu quan sát ở các phút tiếp theo hay không. Chia dữ liệu theo thời gian, không trộn phút cùng phiên giữa train và test; tránh dùng tương lai trong baseline; so sánh với quy tắc ngây thơ (không phát cảnh báo hoặc ngưỡng cố định); báo cáo precision, recall, false alarm rate, thời gian báo trước và coverage theo mã/sàn. Chỉ đánh giá khi đã đủ phiên, có log nguyên trạng và có quy trình xử lý ngày thiếu. Đây là kế hoạch kiểm chứng, chưa phải kết quả đã chạy.


## 8. Hạn chế và sử dụng có trách nhiệm

- Nguồn và điều kiện môn học: mã dùng SSI thay cho NEO API ghi trong yêu cầu được cung cấp. Cần được giảng viên chấp thuận bằng văn bản hoặc thay nguồn; nếu không, tiêu chí nguồn có rủi ro chưa đạt.
- Độ phủ và lịch sử: baseline đã rút về tối đa 10 phiên để tăng khả năng có mẫu, nhưng vẫn cần đủ 10 phiên và 120 bar hợp lệ cho từng mã/pha; dữ liệu 15 ngày bar tại thời điểm đối soát có độ phủ không đồng đều. OHLC nhiều năm nhưng chỉ 445 mã có dòng ngày 23/11/2026 trong tổng 1.521 mã; không diễn giải thiếu dòng là giá không đổi hay mã không giao dịch nếu chưa có cờ nguồn chứng minh.
- Tính real-time: WebSocket là đẩy sự kiện, nhưng connected không đồng nghĩa dữ liệu vừa ghi DB. Người dùng cần đối chiếu timestamp nhận, timestamp lưu và trạng thái writer; khi không đủ mới, biểu đồ phải được hiểu là dữ liệu lưu gần nhất.
- Độ sâu và mô phỏng: chỉ dùng lượng hiển thị tối đa ba mức tại snapshot; không phải cam kết khớp, không bao gồm phí, lệnh ẩn, vị trí hàng đợi hoặc tác động giá.
- Ngưỡng/cảnh báo: phân vị và các hệ số là quy ước sàng lọc cần kiểm định ngoài mẫu; không chứng minh biến động bất thường sẽ tiếp diễn.
- Bảo mật: không đưa SSI API key/secret, thông tin tài khoản, IP riêng tư hoặc DB chứa dữ liệu cá nhân lên GitHub, báo cáo hay video. Mẫu cấu hình chỉ để trống biến bí mật; dùng .env cục bộ.

Cách sử dụng an toàn: xem mọi kết quả như thông tin nghiên cứu; kiểm tra thời gian, độ phủ và cờ chất lượng; đối chiếu với nguồn chính thức; không dùng duy nhất SLI để ra quyết định đầu tư hoặc đặt lệnh.


## 9. Hướng phát triển

- Xin xác nhận nguồn SSI thay NEO; nếu không được duyệt, lập kế hoạch thay adapter nguồn mà giữ schema và tầng phân tích.
- Tiếp tục tích lũy lịch sử có độ phủ kiểm soát; xây báo cáo per-session/per-exchange/per-symbol coverage và kiểm định độ nhạy của baseline 10 phiên trước khi dùng cho kết luận dài hạn.
- Ghi bộ đếm đầy đủ cho nhận, hợp lệ, không hợp lệ, gộp, trùng, spool, retry, đã ghi và rớt; thiết lập đối soát cuối phiên và cảnh báo trễ writer.
- Thiết kế kiểm định ngoài mẫu cho cảnh báo: định nghĩa trước mục tiêu, thời hạn phản ứng, benchmark, precision/recall và chi phí cảnh báo; giữ ngưỡng thí điểm cho đến khi có kết quả.
- Tạo bản dữ liệu demo SSI đã loại credential/định danh nhạy cảm, kịch bản phát lại xác định, cùng báo cáo checksum để người chấm chạy lại.
- Đo p50/p95 API, kích thước payload, tuổi dữ liệu và browser long tasks; ưu tiên tối ưu truy vấn và tải lười thay vì tăng tần suất polling.

## 10. Kết luận


SLI đã triển khai được một sản phẩm quan sát thanh khoản có chuỗi xử lý dữ liệu, lưu trữ, công thức vi cấu trúc, xếp hạng/cảnh báo/mô phỏng và giao diện giải thích. Sản phẩm sử dụng nhiều trường kinh tế có quan hệ trực tiếp tới chi phí giao dịch và trạng thái sổ lệnh, đồng thời thể hiện nguồn, thời gian và cờ dữ liệu.


Bằng chứng định lượng trong báo cáo vẫn chốt ngày 25/11/2026: bộ test được ghi nhận khi đó là 69 test đạt. Dữ liệu chưa xác nhận độ phủ đồng đều, hiệu quả tài chính ngoài mẫu, độ phù hợp của baseline 10 phiên hiện hành hay tính tương đương với NEO API. Cấu hình 10 phiên là thay đổi vận hành so với cấu hình cũ, không được coi là kết quả kiểm định mới. Phần giao diện được cập nhật mô tả theo mã nguồn ngày 30/11/2026 nhưng chưa được diễn giải thành kết quả kiểm thử mới. Trước khi nộp cần xử lý yêu cầu nguồn NEO/SSI, bổ sung ảnh/demo thật và cung cấp bản dữ liệu tái lập an toàn.


## Tài liệu tham khảo


[1] Cont, R., Kukanov, A., & Stoikov, S. (2014). The Price Impact of Order Book Events. Journal of Financial Econometrics, 12(1), 47–88. https://doi.org/10.1093/jjfinec/nbt003


[2] Glosten, L. R., & Milgrom, P. R. (1985). Bid, ask and transaction prices in a specialist market with heterogeneously informed traders. Journal of Financial Economics, 14(1), 71–100. https://doi.org/10.1016/0304-405X(85)90044-3


[3] Hyndman, R. J., & Fan, Y. (1996). Sample Quantiles in Statistical Packages. The American Statistician, 50(4), 361–365. https://doi.org/10.1080/00031305.1996.10473566


[4] SSI Digital. SSI Developers – API Reference, FastConnect WebSocket FAQ, Market Data FAQ và FastConnectData Specs v2.0. https://developers.ssi.com.vn/en/docs/api-reference ; https://developers.ssi.com.vn/en/docs/faq/websocket ; https://developers.ssi.com.vn/docs/faq/market-data ; https://www.ssi.com.vn/upload/files/KHCN/fast%20connect/FastConnectData_Specs_v2_0.pdf. Truy cập 25/11/2026.


[5] Tài liệu dự án Stock Liquidity Intelligence: README.md; src/sli/analytics.py; src/sli/ranking.py; src/sli/database.py; src/sli/market_context_service.py; src/sli/bookwalk.py; src/sli/ssi_collector.py; scripts/daily_ohlc_worker.py; frontend/. Mô tả giao diện đối chiếu mã nguồn ngày 30/11/2026; số liệu nội bộ chốt 25/11/2026.


## Phụ lục A. Từ điển biến rút gọn


|Biến|Ý nghĩa|Đơn vị / lưu ý|
|---|---|---|

|bid₁, ask₁|Giá mua tốt nhất và giá bán tốt nhất quan sát được.|đồng/cổ phiếu; chỉ snapshot hiện có.|

|spread_bps|Chênh lệch ask₁−bid₁ chia midpoint × 10.000.|điểm cơ bản; thiếu một phía thì không tính.|

|bid_depth₃ / ask_depth₃|Tổng lượng/giá trị ở ba mức giá mua/bán đầu sổ.|cổ phiếu và đồng; lượng hiển thị.|

|queue_imbalance|(tổng lượng bid−ask)/(tổng lượng bid+ask).|[-1,1]; trạng thái snapshot, không phải OFI.|

|trade_value|Tổng giá khớp × khối lượng khớp.|đồng; tính từ TradeMessage được lưu.|

|ADV20|Trung bình khối lượng OHLC 20 phiên hợp lệ trước đó.|cổ phiếu/phiên; thiếu phiên thì không đủ điều kiện.|

|OHLC|Giá mở cửa/cao nhất/thấp nhất/đóng cửa và khối lượng ngày.|dữ liệu ngày SSI REST; độ phủ mã thay đổi.|


## Phụ lục B. Checklist trước khi nộp

- Điền họ tên, mã sinh viên, lớp và giảng viên; xác nhận ngày/chính tả theo biểu mẫu môn học.
- Xin chấp thuận SSI thay NEO bằng email/văn bản và trích dẫn ở đây; nếu không có thì không đánh dấu tiêu chí nguồn là đạt.
- Tự chụp 3 ảnh trong các vị trí đã đánh dấu; che credential và thông tin cá nhân; thêm caption ngày, trang, trạng thái dữ liệu.
- Chạy lại test trên đúng source trước nộp và thay số nếu khác 69 passed.
- Tạo bản demo dữ liệu được phép chia sẻ hoặc ghi rõ người chấm cần cấu hình SSI cục bộ; không đưa .env hoặc SQLite riêng tư lên repository.
- Kiểm tra link DOI/SSI, cập nhật định dạng trích dẫn theo hướng dẫn giảng viên.
