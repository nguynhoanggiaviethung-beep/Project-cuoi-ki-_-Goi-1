# Stock Liquidity Intelligence

> Dashboard nghiên cứu thanh khoản cổ phiếu Việt Nam từ dữ liệu SSI: theo dõi sổ lệnh, spread, độ sâu, giao dịch khớp và OHLC lịch sử.

![Sơ đồ tổng quan Stock Liquidity Intelligence](docs/images/project-architecture.svg)

## SLI trong một phút

| Bạn muốn… | Mở trang |
|---|---|
| Quan sát thị trường, spread và độ sâu | **Tổng quan** |
| Ghi chú mã và theo dõi vị thế cá nhân | **Danh mục của tôi** |
| Xem sổ lệnh, lịch sử và mô phỏng trên snapshot | **Chi tiết cổ phiếu** |
| Sàng lọc theo dữ liệu đủ điều kiện | **Xếp hạng · Cảnh báo** |
| Kiểm tra nguồn, độ phủ và chất lượng | **Dữ liệu & phương pháp** |

**SLI chỉ hỗ trợ quan sát và nghiên cứu:** không dự báo giá, không khuyến nghị mua/bán và không gửi lệnh.

## Dữ liệu và giới hạn

| Nguồn / lớp | Nội dung | Lưu ý |
|---|---|---|
| SSI FastConnect · WebSocket | Quote, sổ lệnh, TradeMessage | Dữ liệu theo sự kiện; không nội suy phần thiếu |
| SSI Market Data · REST | OHLC ngày | Không thể khôi phục lịch sử sổ lệnh hoặc từng giao dịch |
| SQLite cục bộ | Database chính, spool bền và kho theo ngày | Bị loại khỏi Git; muốn xem lịch sử cần nhận bản database riêng |
| Dashboard | FastAPI + Streamlit | Kết nối chưa có nghĩa là message đã được ghi |

## Luồng dữ liệu

![Sơ đồ chi tiết vòng đời dữ liệu](docs/images/system-data-lifecycle.svg)

~~~mermaid
flowchart LR
    WS["SSI FastConnect<br/>quote · sổ lệnh · giao dịch"] --> C["Collector"]
    C --> S["Spool bền"]
    S --> DB["SQLite chính"]
    DB --> A["Chỉ tiêu và cảnh báo"]
    REST["SSI Market Data REST<br/>OHLC ngày"] --> OHLC["OHLC worker"] --> DB
    A --> API["FastAPI"] --> UI["Dashboard Streamlit"]
    S -. "retry ngoài phiên" .-> DB
~~~

**Điểm cần nhớ:** chỉ xác nhận drain hoàn tất khi worker kết thúc sạch và quote, trade, bar đều bằng 0. OHLC là luồng riêng; nó không thay thế dữ liệu WebSocket.

## Cấu trúc dự án

![Sơ đồ cấu trúc repository](docs/images/project-structure.svg)

Các thư mục cần biết: src/sli (API, lưu trữ, phân tích), frontend (giao diện), scripts (launcher và worker), docs/images (sơ đồ), tests (kiểm thử).

## Hướng dẫn chạy chi tiết trên Windows

FastAPI chạy nội bộ ở cổng 8000; Streamlit hiển thị dashboard ở cổng 8501; collector là worker riêng.

![Sáu bước chạy SLI lần đầu trên Windows](docs/images/quick-start-windows.svg)

### 1. Kiểm tra yêu cầu

- Windows 10/11 và PowerShell.
- Python 3.10 trở lên, có Python Launcher `py`.
- Khóa SSI FastConnect hợp lệ (`SSI_API_KEY`, `SSI_API_SECRET`) nếu cần thu thập dữ liệu thật. Dashboard và dữ liệu đã lưu vẫn có thể mở khi chưa cấu hình khóa.
- Nếu database đã có sẵn, giữ nguyên thư mục `database`; không xóa hoặc đổi tên các file SQLite khi cập nhật mã nguồn.

Mở thư mục dự án trong VS Code rồi chọn **Terminal → New Terminal** để PowerShell tự mở đúng thư mục gốc (thư mục có `app.py`, `streamlit_app.py` và `requirements-streamlit.txt`). Hoặc mở PowerShell tại thư mục đó bằng File Explorer. Xác nhận trước khi tiếp tục:

```powershell
if (-not (Test-Path .\app.py) -or -not (Test-Path .\streamlit_app.py) -or -not (Test-Path .\requirements-streamlit.txt)) {
    throw "Bạn đang không ở thư mục gốc dự án. Hãy mở đúng thư mục có app.py."
}
py -3 --version
```

Cần Python 3.10 trở lên. Nếu lệnh `py -3` không nhận diện được, cài Python từ python.org và bật tùy chọn Python Launcher; sau đó mở lại PowerShell.

### 2. Tạo môi trường Python

Tạo môi trường lần đầu; nếu đã có thì lệnh sẽ dùng lại. Cài thư viện bằng Python trong môi trường dự án để tránh cài nhầm vào Python toàn máy:

```powershell
if (-not (Test-Path .\.venv\Scripts\python.exe)) {
    py -3 -m venv .venv
}
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements-streamlit.txt
```

`requirements-streamlit.txt` cài bộ phụ thuộc đã khóa trong `requirements.lock`. Lần cài đầu cần Internet và có thể mất vài phút. Nếu cài bị ngắt, chạy lại hai lệnh pip ở trên.

### 3. Chọn dữ liệu và cấu hình cục bộ

#### Chọn dữ liệu cần dùng

- **Chỉ mở dashboard để xem dữ liệu đã lưu:** không cần khóa SSI. Database runtime bị loại khỏi Git, nên một bản clone mới có thể chưa có dữ liệu lịch sử. Nếu cần trình bày dữ liệu mẫu/lịch sử, người chuẩn bị dự án phải gửi riêng một bản SQLite đã kiểm tra và được phép chia sẻ; đặt đúng tên `database\sli.sqlite3`. Hãy xác nhận `DB_PATH` trong `.env` không trỏ sang nơi khác. Không chép file khi ứng dụng/worker đang ghi. Không nhận database thì ứng dụng vẫn mở được nhưng các bảng/biểu đồ lịch sử có thể trống.
- **Thu thập dữ liệu SSI thật:** cần khóa SSI FastConnect hợp lệ do chủ tài khoản cung cấp. Chỉ khi được cấp khóa, tạo cấu hình cục bộ:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

Điền `SSI_API_KEY` và `SSI_API_SECRET`; giữ `DB_PATH=database/sli.sqlite3` nếu dùng vị trí mặc định. Không gửi khóa trong chat, không chụp/quay màn hình `.env` và không commit `.env` hoặc database. Không có khóa thì dashboard không tự lấy dữ liệu realtime.

Kiểm tra database trước buổi demo bằng lệnh `Test-Path .\database\sli.sqlite3`. Nếu kết quả là `False`, ứng dụng vẫn khởi chạy nhưng sẽ không có lịch sử để trình bày; hãy xin người chuẩn bị dự án gửi bản database mẫu riêng. Không đưa database runtime vào Git để giải quyết việc này.

### 4. Khởi chạy giao diện

Trong PowerShell tại thư mục repository:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned
.\scripts\run_streamlit.ps1
```

Launcher kiểm tra `/api/status` ở cổng 8000. Nếu API chưa chạy, nó khởi chạy FastAPI nền; khi FastAPI khởi động ngoài giờ, nó kiểm tra spool và yêu cầu worker phục hồi chạy nếu phát hiện dữ liệu chờ ghi. Sau đó launcher chạy/mở Streamlit tại <http://127.0.0.1:8501/>. Nếu dịch vụ đã khỏe mạnh, launcher dùng lại dịch vụ đó. Nếu cổng bị chiếm nhưng dịch vụ không phản hồi, launcher dừng với thông báo để tránh tạo tiến trình trùng hoặc dừng nhầm tiến trình đang ghi dữ liệu.

Chỉ dùng URL **<http://127.0.0.1:8501/>** để mở dashboard. Cổng 8000 dành cho API và các trang trạng thái; không chạy `app.py` riêng, `streamlit run` riêng hay mở thêm bản giao diện thứ hai.

Để xác nhận cả hai dịch vụ đã sẵn sàng, mở PowerShell thứ hai tại thư mục dự án và chạy:

```powershell
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8501/_stcore/health | Select-Object StatusCode
Invoke-RestMethod http://127.0.0.1:8000/api/status
```

Lệnh đầu trả mã HTTP 200 là giao diện đã lên; lệnh sau trả JSON là backend phản hồi. Khi ngoài phiên, trạng thái `Ngoài phiên` và mốc dữ liệu đã lưu gần nhất là bình thường. Mở dashboard thành công không đồng nghĩa database đã có dữ liệu hoặc collector đang chạy.

<details>
<summary>Thu thập dữ liệu, phục hồi backlog và đồng bộ OHLC (tùy chọn)</summary>

### 5. Bắt đầu thu thập dữ liệu SSI

Mở một cửa sổ PowerShell riêng, vẫn tại thư mục repository:

```powershell
.\.venv\Scripts\python.exe run_collector.py
```

Trong cửa sổ collector, giữ tiến trình chạy trong khung thu thập 08:55–15:05 giờ Việt Nam. Worker kết nối SSI FastConnect, ghi message vào spool bền trước rồi mới chuyển sang database. Đóng tab web không dừng collector. Nút **Kết nối dữ liệu** trên dashboard cũng có thể yêu cầu khởi chạy worker; khóa tiến trình ngăn chạy writer trùng.

Để bắt đầu collector tự động mỗi ngày làm việc, xem mục **Tự khởi chạy collector khi đăng nhập Windows** bên dưới. Việc đăng ký tác vụ là tùy chọn; cần máy bật và tài khoản Windows đã đăng nhập.

### 6. Phục hồi dữ liệu đang chờ ghi ngoài phiên

Ngoài khung 08:55–15:05, `run_collector.py` không mở kết nối SSI streaming mới. Nếu spool có dữ liệu chưa ghi, worker chỉ chạy chế độ phục hồi: ghi quote/giao dịch trước rồi xử lý bar; từng mục chỉ bị xác nhận khỏi spool sau khi database ghi thành công. Khi khởi động FastAPI ngoài giờ, ứng dụng kiểm tra backlog và cả báo cáo OHLC lần trước bị chặn/lỗi để yêu cầu worker bảo trì riêng chạy nền. Worker dùng khóa chống chạy đồng thời. Nếu SQLite vẫn bận hoặc một lô lỗi, dữ liệu còn trong spool để thử lại; trạng thái phải là chưa hoàn tất cho đến khi các hàng đợi về 0.

Sau khi xác nhận spool quote/trade/bar đã rỗng, worker tự chạy OHLC catch-up cho tối đa 5 phiên đã hoàn tất gần nhất. Quy trình này cũng được phép chạy cuối tuần/ngày nghỉ để bù phiên giao dịch gần nhất trước đó; REST vẫn gọi tuần tự theo giới hạn tốc độ cấu hình.

Để yêu cầu phục hồi thủ công ngoài phiên, dùng cùng lệnh `run_collector.py` ở bước 5. Lệnh sẽ kiểm tra giờ hiện tại: trong phiên giao dịch thì chạy collector, ngoài phiên thì chỉ phát lại spool rồi thoát. Không dùng nút **Kết nối dữ liệu** để thay thế quy trình theo dõi backlog; xác nhận `quote=0`, `trade=0`, `bar=0` và lượt phục hồi đã kết thúc trước khi kết luận đã xả xong.

Xem tiến độ ở trang **Dữ liệu & phương pháp** hoặc gọi:

- <http://127.0.0.1:8000/api/status> — trạng thái collector, mốc nhận/ghi gần nhất và độ sâu spool quote, trade, bar.
- <http://127.0.0.1:8000/api/collector/runs> — các lượt collector/phục hồi gần đây và trạng thái kết thúc.
- <http://127.0.0.1:8000/api/quality> — chất lượng và độ phủ dữ liệu đã lưu.

Log collector/phục hồi: `logs\ssi_worker.log`. Log backend: `logs\fastapi-streamlit.out.log` và `logs\fastapi-streamlit.err.log`. Không mở thêm worker nếu lượt hiện tại còn trạng thái `running`; xem log và API trước, vì khóa tiến trình sẽ bỏ qua lần chạy trùng.

### 7. Đồng bộ OHLC lịch sử

`scripts/daily_ohlc_worker.py` đồng bộ OHLC sau phiên khi collector đã dừng sạch và spool quote/trade/bar rỗng. `scripts/ohlc_catchup_worker.py` bù tối đa 5 phiên gần nhất theo trạng thái từng mã. Dashboard chỉ đọc OHLC đã ghi, không gọi SSI REST trong lúc tải trang. Tác vụ tự động cài đặt ở bước tùy chọn bên dưới; để chạy thủ công ngoài phiên, trước tiên xác nhận collector dừng và backlog đã về 0, rồi chạy:

```powershell
.\.venv\Scripts\python.exe scripts\ohlc_catchup_worker.py
```

Không chạy đồng bộ OHLC đồng thời với collector hoặc khi spool còn backlog. Các lời gọi REST được tuần tự hóa và có khoảng nghỉ cấu hình bảo thủ; xác nhận hạn mức SSI hiện hành trước khi tăng tốc.

</details>

### 8. Dừng và mở lại ứng dụng

- Đóng tab trình duyệt chỉ đóng trang, không dừng tiến trình.
- `Ctrl+C` trong cửa sổ Streamlit dừng giao diện Streamlit; FastAPI và collector có thể vẫn chạy.
- Dừng collector bằng nút dừng trong giao diện hoặc gửi `Ctrl+C` trong cửa sổ chạy `run_collector.py`; chờ worker báo đã dừng và xả queue/spool. Không đóng cưỡng bức cửa sổ khi còn backlog.
- Chạy lại `scripts\run_streamlit.ps1` để mở lại giao diện. Launcher sẽ tái sử dụng dịch vụ khỏe mạnh và không chủ động khởi động lại collector.

### 9. Xử lý sự cố thường gặp

~~~mermaid
flowchart TD
    A["Dashboard trống / thiếu dữ liệu"] --> B{"Có database cục bộ?"}
    B -- "Không" --> C["Xin bản SQLite demo riêng"]
    B -- "Có" --> D{"API /api/status phản hồi?"}
    D -- "Không" --> E["Kiểm tra cổng 8000/8501 và log backend"]
    D -- "Có" --> F{"Cần realtime?"}
    F -- "Không" --> G["Ngoài phiên: xem dữ liệu đã lưu"]
    F -- "Có" --> H{"Collector và khóa SSI hoạt động?"}
    H -- "Không" --> I["Cấu hình .env và chạy collector trong giờ"]
    H -- "Có" --> J["Kiểm tra quote/trade/bar queue và log"]
~~~

<details>
<summary>Các cách xử lý lỗi thường gặp</summary>

1. **Trang không mở:** kiểm tra `http://127.0.0.1:8000/api/status` và `http://127.0.0.1:8501/_stcore/health`; đọc log backend ở `logs\fastapi-streamlit.err.log`. Nếu launcher báo cổng đã bị chiếm, không chạy thêm bản `app.py`; xác định dịch vụ nào đang nghe cổng trước. Nếu lệnh cài thư viện lỗi, chạy lại lệnh pip trong bước 2 và kiểm tra Internet.
2. **Không có dữ liệu realtime:** xác nhận đang trong phiên, `.env` có khóa SSI hợp lệ và xem `/api/status` để phân biệt socket kết nối, đăng ký kênh, message nhận được và message đã ghi. Trạng thái `connected` riêng lẻ không chứng minh quote đã được lưu.
3. **Có mục chờ ghi:** xem `spool_queue_depths` trong `/api/status` và `logs\ssi_worker.log`. Nếu tác vụ Task Scheduler đã cài, supervisor tiếp tục thử phát lại spool ngoài phiên kể cả khi web tắt. Nếu chưa cài tác vụ, cần khởi chạy `scripts\ssi_worker.py` ngoài phiên để phục hồi một lượt; không mở writer thứ hai khi lượt phục hồi đang chạy. Nếu lỗi DB còn tiếp diễn, không xóa spool/database; các mục sẽ được thử lại và vẫn được giữ trong spool.
4. **Biểu đồ hoặc xếp hạng thiếu dữ liệu:** kiểm tra ngày OHLC gần nhất và độ phủ tại trang **Dữ liệu & phương pháp** cùng `/api/quality`. OHLC lịch sử không thể tái tạo quote sổ lệnh hay từng giao dịch WebSocket đã bỏ lỡ.
5. **Giao diện còn trạng thái cũ sau cập nhật mã:** dùng nút làm mới của dashboard hoặc tải lại trình duyệt. Chỉ khởi động lại backend khi cần nạp phiên bản Python mới; không dừng collector đang thu thập.

</details>

### Tự khởi chạy collector khi đăng nhập Windows

Tùy chọn này đăng ký các tác vụ Task Scheduler: supervisor collector lúc 08:55, đồng bộ OHLC SSI lúc 15:10 và catch-up lúc 02:00/15:30 từ thứ Hai đến thứ Sáu. Máy cần bật, đăng nhập và có kết nối mạng. Sau 15:05, supervisor tự kiểm tra spool và thử phát lại quote/giao dịch rồi bar với thời gian chờ tăng dần, không phụ thuộc dashboard/web. Việc thử lại tiếp tục đến 08:45 trước phiên giao dịch kế tiếp; nếu còn lỗi, các mục vẫn được giữ nguyên trong spool và lượt sau tiếp tục thử. OHLC chỉ chạy sau khi spool rỗng; các tác vụ ghi dùng khóa chống chạy trùng.

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned
.\scripts\install_daily_collector_task.ps1
```

Task Scheduler không lưu khóa SSI; worker đọc `.env`. Gỡ tác vụ:

```powershell
Unregister-ScheduledTask -TaskName "Stock Liquidity Intelligence - SSI Collector" -Confirm:$false
Unregister-ScheduledTask -TaskName "Stock Liquidity Intelligence - SSI Daily OHLC" -Confirm:$false
Unregister-ScheduledTask -TaskName "Stock Liquidity Intelligence - SSI OHLC Catch-up" -Confirm:$false
```

<details>
<summary>Chi tiết vận hành, dữ liệu và phương pháp</summary>

## Đồng bộ mã nguồn lên GitHub

- Thư mục `database/backups/` và các database runtime được giữ cục bộ; chúng không cần đồng bộ để cập nhật mã nguồn. `.gitignore` chặn các backup SQLite lớn khỏi commit.
- Cập nhật bình thường bằng **Sync Changes** trong VS Code hoặc `git pull --rebase` rồi `git push`. Trước khi đồng bộ, xem Source Control để chắc chắn chỉ có mã nguồn/tài liệu cần gửi.
- Nếu GitHub báo `GH001: Large files detected`, một file lớn đã nằm trong commit chưa push. Chỉ thêm `.gitignore` hoặc xóa file ở thư mục làm việc là chưa đủ: phải loại file đó khỏi toàn bộ lịch sử commit chưa push. Giữ nguyên database cục bộ; không xóa database chính và không force-push lên nhánh dùng chung.
## Cổng chạy

Chỉ mở giao diện tại <http://127.0.0.1:8501/> và chỉ khởi chạy bằng `scripts\run_streamlit.ps1`. Launcher kiểm tra sức khỏe, tái sử dụng FastAPI/Streamlit nếu đang chạy, và chỉ khởi tạo phần còn thiếu; không tạo thêm bản chạy song song. Cổng 8000 là backend nội bộ cần cho dashboard được nhúng, không phải địa chỉ giao diện thứ hai. Nếu một cổng bị chiếm nhưng dịch vụ không khỏe mạnh, kiểm tra tiến trình thay vì chạy thêm lệnh `app.py` hoặc `streamlit run`.

## Đồng bộ lịch sử và vận hành dữ liệu

- Lúc 15:05, supervisor dừng collector graceful, rồi tự retry spool quote/trade/bar ngoài phiên đến khi rỗng hoặc đến 08:45 trước phiên kế tiếp. Retry chạy từ tiến trình supervisor/Task Scheduler, không cần web mở. Mỗi lượt chỉ chạy một writer; khi DB tạm khóa, spool giữ dữ liệu và supervisor thử lại với backoff. Nếu quá hạn trước phiên mới, supervisor dừng worker theo cây tiến trình để không chặn collector ngày kế tiếp; spool chưa xác nhận vẫn được giữ.
- Chỉ sau khi spool quote/trade/bar rỗng, supervisor mới khởi chạy `scripts/daily_ohlc_worker.py`; worker OHLC cũng xác nhận lượt collector hôm nay đã kết thúc sạch trước khi ghi.
- Worker OHLC sau phiên gọi SSI REST tuần tự, cách nhau tối thiểu 1 giây. Tác vụ catch-up chạy lúc 02:00 trước phiên mới, kiểm tra tối đa 5 phiên giao dịch gần nhất và bù OHLC còn thiếu cho tới phiên đã đủ; chỉ ghi khi collector không chạy và spool quote/trade/bar rỗng. Tiến độ từng mã được ghi nguyên tử tại `database/ops/daily-ohlc-sync.json`; nếu bị gián đoạn, lượt sau chỉ gọi lại các mã/ngày còn thiếu. Dashboard chỉ đọc dữ liệu đã lưu, không đồng bộ REST trong request giao diện. Đây là giới hạn bảo thủ phía ứng dụng; điều khoản/quota SSI có hiệu lực cần được xác nhận riêng trước khi tăng tốc.
- Web đọc báo cáo độ phủ OHLC từ tệp ops; ngày OHLC và `fetched_at` của từng mã trong bảng lịch sử phản ánh dữ liệu thực sự đã lưu.
- Quote và trade được lưu trong database chính và kho SQLite theo ngày. Các biểu đồ đọc dữ liệu đã chuẩn hóa trong database chính.
- Khi database không có bar cho một mã/phút, điều đó không tự động có nghĩa là lỗi ghi: nguồn có thể không gửi cập nhật cho mã đó trong phút ấy.
- Lịch sử xếp hạng, spread và độ sâu phụ thuộc vào dữ liệu thực tế đã thu thập. Không thể khôi phục dữ liệu WebSocket của những phiên máy không chạy collector.
- SSI FastConnect TradeMessage là dữ liệu từng giao dịch khi streaming. SSI REST có OHLC và số liệu tổng hợp ngày, không có API time-and-sales để tải lại từng khớp lệnh lịch sử; ứng dụng không dựng dữ liệu khớp giả từ OHLC.

### Đối soát độ phủ bar của các phiên đã lưu

Nếu số bar_count/symbol_count trong bảng sessions không khớp với bars_1m sau khi nhập kho ngày hoặc dựng lại bar, chạy lệnh bảo trì sau trong PowerShell. Lệnh chỉ cập nhật bảng tổng hợp phiên, không xóa bar/OHLC và không dừng collector:

~~~powershell
.\.venv\Scripts\python.exe scripts\reconcile_session_summaries.py
~~~

Độ phủ sổ lệnh (bar) và độ phủ OHLC là hai phép đo riêng. Nguồn SSI gửi quote theo sự kiện nên ứng dụng không thể bảo đảm 100% mọi mã/phút nếu nhà cung cấp không gửi dữ liệu; dashboard phải báo tỷ lệ thực tế thay vì nội suy dữ liệu thiếu.

### Tái lập kết quả và chuẩn bị nghiệm thu

1. Tạo môi trường theo phần Cài đặt, cấu hình khóa SSI trong `.env` cục bộ (không đưa khóa hoặc database vào báo cáo/kho mã).
2. Chạy `.\.venv\Scripts\python.exe -m pytest` để kiểm tra logic không cần kết nối SSI.
3. Chạy `.\.venv\Scripts\python.exe scripts\reconcile_session_summaries.py` sau khi collector đã xả xong; lưu đầu ra và `/api/quality` làm bằng chứng độ phủ. Lệnh chỉ cập nhật tổng hợp từ bar SSI đã lưu.
4. Demo 3–5 phút: chỉ trạng thái đã lưu/đã nhận trong `/api/status`, mở một biểu đồ lịch sử, mở xếp hạng hoặc cảnh báo và chỉ rõ trường dữ liệu → phép tính → kết quả; kết thúc bằng giới hạn dữ liệu thiếu và không khẳng định lợi nhuận. Dùng phiên bản đã lưu nếu ngoài giờ; không cần phát lại dữ liệu giả.
5. Ghi ngày, mã nguồn/commit, phiên giao dịch, số bar/mã và phiên bản test vào biên bản nghiệm thu. Không quay/chia sẻ màn hình `.env`, khóa, đường dẫn riêng tư hoặc hồ sơ cá nhân.

### Xác minh luồng realtime và ghi database

`/api/status` và `/api/quality` báo riêng trạng thái quote và trade. Chỉ trạng thái `live` / `realtime_verified=true` mới có nghĩa là worker còn sống, socket đã nối, SSI xác nhận đăng ký đủ kênh, đã nhận message mới, đã ghi ít nhất một bản ghi hợp lệ vào SQLite, database không bận và hàng đợi không có message bị rớt. `connected` một mình chỉ xác nhận socket, không chứng minh dữ liệu đang đến hoặc đã được lưu. Các trạng thái `subscription_unverified`, `awaiting_quote`, `awaiting_persistence`, `persistence_error`, `persistence_stale` và `degraded` chỉ rõ mắt xích cần xử lý; quote và trade được đánh giá độc lập. Ngoài giờ giao dịch liên tục, hệ thống báo `outside_session` và hiển thị mốc dữ liệu gần nhất thay vì gọi dữ liệu cũ là LIVE.

Trang **Dữ liệu & phương pháp** hiển thị đăng ký sàn/kênh, ACK, message, mốc ghi DB, độ dài hàng đợi và số message rớt. Cơ chế health đọc snapshot heartbeat đã lấy nền, không quét lịch sử hay chờ truy vấn biểu đồ trong request giao diện. Các cột health mới được thêm bằng migration khi collector/backend khởi động lần kế tiếp; không tự chạy migration giữa một phiên thu dữ liệu.

Schema INV-C `portfolio_positions` được tạo bằng migration bổ sung khi FastAPI backend khởi động; migration không chạy full bootstrap hoặc đổi chế độ WAL của database lịch sử. Worker SSI chạy tách tiến trình, nên cập nhật backend để nạp route không yêu cầu khởi chạy lại worker. Hồ sơ vị thế được lưu cục bộ và bắt đầu rỗng; người dùng tự thêm vị thế thật, ứng dụng không tạo dữ liệu danh mục mẫu.

### Bản đồ thanh khoản trên trang Tổng quan

Bản đồ chỉ đưa một mã lên biểu đồ khi dữ liệu SSI đã lưu trong khoảng thời gian đang chọn có tối thiểu **15 bar một phút hợp lệ** và tổng cộng **100 snapshot**. Đây là ngưỡng mẫu riêng cho bản đồ khám phá; không thay đổi ngưỡng của bảng xếp hạng/cảnh báo hoặc baseline 10 phiên. Mã thiếu spread hay độ sâu hợp lệ cũng không được vẽ. Nếu muốn xem nhiều mã hơn, có thể chọn cửa sổ dài hơn hoặc một khoảng lịch sử có dữ liệu.

Hai ngưỡng có thể cấu hình bằng biến môi trường `LIQUIDITY_MAP_MIN_BARS` và `LIQUIDITY_MAP_MIN_SNAPSHOTS` (mặc định lần lượt là `15` và `100`). API trả số mã ứng viên, số mã đủ điều kiện và ngưỡng đang dùng để giao diện giải thích kết quả. Ngưỡng thấp hơn giúp tăng độ phủ nhưng mỗi mã có ít quan sát hơn, vì vậy trung vị spread/độ sâu trên bản đồ có thể kém ổn định; đây chỉ là so sánh tương đối, không phải xếp hạng hay khuyến nghị giao dịch.

### Quy tắc baseline và cơ sở ngưỡng

![Minh họa điều kiện baseline: 10 phiên và 120 bar một phút](docs/images/baseline-window.svg)

Baseline cần đồng thời tối thiểu **10 phiên hoàn tất riêng biệt** và **120 bar một phút hợp lệ**; 120 bar là quan sát theo phút, không phải 120 phiên. Hệ thống lấy tối đa 10 phiên gần nhất; nếu thiếu một điều kiện thì báo chưa đủ baseline và không gán nhãn. Mẫu cùng pha được ưu tiên, thiếu thì gộp các pha hợp lệ của chính mã đó.

P25/P75 mô tả vùng thuận lợi; P90/P10 là hai đuôi căng thẳng. Phân vị dùng nội suy Type 7. Đây là quy ước sàng lọc nội bộ, chưa chứng minh khả năng dự báo/lợi nhuận và không phải ngưỡng bắt buộc của các sở.

Cảnh báo mất cân bằng sổ lệnh dùng P90 của trị tuyệt đối queue imbalance trong baseline đủ điều kiện của cùng mã/sàn/pha; không dùng ngưỡng tuyệt đối 0,60 chung cho mọi mã. Cảnh báo cần ba bar hợp lệ liên tiếp để bỏ dao động đơn lẻ; thời gian chờ 15 phút chỉ hạn chế lặp thông báo, không phải ngưỡng dự báo.

Nhãn phiên thanh khoản đột biến chỉ được gắn khi giá trị/khối lượng phiên lớn hơn P95 của 20 phiên OHLC SSI đã hoàn tất ngay trước đó; phiên đang xét không tham gia tính ngưỡng. Khi có dưới 20 phiên trước, kết quả là “chưa đủ baseline”, không phải “không đột biến”. Các ngưỡng kiểm thử tính toán và tính nhân quả tự động; hiệu quả dự báo hoặc sinh lợi chưa được xác nhận bằng kiểm định ngoài mẫu.

### Phân tích vị thế INV-C

Trang Danh mục của tôi → Vị thế đang nắm giữ lưu số cổ phiếu, giá vốn, ngày mua và ghi chú trong SQLite cục bộ. Số phiên thoát ước tính được tính bằng số cổ phiếu / (ADV20 × tỷ lệ tham gia); cần đủ 20 phiên OHLC có khối lượng. Tỷ lệ tham gia mặc định 10%, người dùng có thể chọn 5–30%. Mô phỏng bán theo bid dùng snapshot SSI và tối đa ba mức hiển thị; kết quả không phải cam kết khớp lệnh và hệ thống không gửi lệnh.

</details>

## Cấu hình thường dùng

Các giá trị có thể đặt trong `.env`; xem đầy đủ tên và chú thích trong `.env.example`.

| Biến | Mặc định | Ý nghĩa |
|---|---:|---|
| `DB_PATH` | `database/sli.sqlite3` | Đường dẫn database SQLite chính |
| `SLI_HOST` | `127.0.0.1` | Địa chỉ web server lắng nghe |
| `SLI_PORT` | `8000` | Cổng web server |
| `HISTORY_START_DATE` | `2000/01/01` | Ngày bắt đầu yêu cầu OHLC lịch sử từ SSI |
| `MARKET_HOLIDAYS` | *(trống)* | Ngày nghỉ đã xác nhận, phân cách bằng dấu phẩy |
| `MARKET_CLOCK_OVERRIDE` | *(trống)* | Chỉ dùng giả lập đồng hồ khi kiểm tra giao diện; để trống khi chạy thật |

## Phát triển và kiểm thử

Cài thêm công cụ phát triển nếu cần:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest
```

Các kiểm thử không cần khóa SSI; việc lấy dữ liệu thật cần thông tin xác thực FastConnect hợp lệ trong `.env`.

## Giao diện Streamlit

Streamlit tại cổng 8501 là giao diện duy nhất dành cho người dùng. `streamlit_app.py` nhúng dashboard để giữ nguyên giao diện và tương tác; FastAPI tại cổng 8000 chỉ phục vụ nội bộ cho iframe và API. Chạy dự án bằng `scripts\run_streamlit.ps1`; không khởi chạy `app.py` riêng hoặc mở cổng 8000 làm giao diện.

Các trang Streamlit gồm tổng quan, danh mục cục bộ, chi tiết mã, xếp hạng, lịch sử cảnh báo và trạng thái/chất lượng dữ liệu. Những phép tính nặng chỉ tải khi người dùng mở hoặc yêu cầu trang tương ứng. Trong phiên, phần biểu đồ được làm mới định kỳ và cache ngắn; ngoài phiên, giao diện đọc lịch sử đã lưu với cache dài hơn. Nút làm mới chủ động xóa cache.

Tắt Streamlit không dừng FastAPI hay collector. Backend và database không bị thay thế; Streamlit đọc/ghi hồ sơ người dùng qua API hiện có và không tự ghi vào SQLite.


