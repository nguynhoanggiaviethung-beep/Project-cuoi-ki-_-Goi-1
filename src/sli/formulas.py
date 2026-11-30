"""Canonical Vietnamese formula descriptions used by the data hub UI."""

FORMULAS = [
    {
        "id": "mid", "name": "Giá giữa", "formula": "(Giá bán tốt nhất + Giá mua tốt nhất) / 2",
        "meaning": "Mốc giá tham chiếu nằm giữa hai báo giá tốt nhất.",
        "limit": "Chỉ tính được khi có đủ giá mua và giá bán hợp lệ.",
        "inputs": ["Giá mua mức 1", "Giá bán mức 1"],
    },
    {
        "id": "spread", "name": "Chênh lệch mua – bán", "formula": "(Giá bán mức 1 − Giá mua mức 1) / Giá giữa × 10.000",
        "meaning": "Khoảng cách báo giá tốt nhất quy đổi thành điểm cơ bản so với giá giữa.",
        "limit": "Đây là chênh lệch theo báo giá, chưa gồm phí, trượt giá hay khả năng khớp.",
        "inputs": ["Giá mua mức 1", "Giá bán mức 1"],
    },
    {
        "id": "depth", "name": "Độ sâu ba mức", "formula": "Tổng (Giá từng mức × Khối lượng từng mức), tối đa ba mức mỗi phía",
        "meaning": "Giá trị lượng mua và bán đang hiển thị gần giá hiện tại.",
        "limit": "Lệnh có thể bị hủy; ba mức đầu không đại diện toàn bộ sổ lệnh.",
        "inputs": [],
    },
    {
        "id": "imbalance", "name": "Mất cân bằng khối lượng chờ", "formula": "(Tổng khối lượng mua − Tổng khối lượng bán) / (Tổng khối lượng mua + Tổng khối lượng bán)",
        "meaning": "Chuẩn hóa chênh lệch lượng niêm yết về khoảng từ −1 đến +1.",
        "limit": "Mô tả ảnh chụp sổ lệnh; không phải dòng lệnh ròng và không dự báo chiều giá.",
        "inputs": ["Khối lượng mua", "Khối lượng bán"],
    },
    {
        "id": "buy_cost", "name": "Chi phí mua ngay minh họa", "formula": "Đi lần lượt các mức bán đang hiển thị; giá vốn bình quân = Tổng (giá × lượng lấy) / Tổng lượng lấy",
        "meaning": "Minh họa lượng lệnh giả định có thể lấy trong các mức bán đang hiển thị.",
        "limit": "Không mô phỏng hàng đợi, lệnh ẩn, lệnh bị hủy hay tác động lên thị trường.",
        "inputs": [],
    },
]


LIMITATIONS = [
    "Chỉ quan sát tối đa ba mức giá đầu; không có toàn bộ sổ lệnh.",
    "Ảnh chụp dữ liệu tĩnh có thể thay đổi hoặc bị hủy trước khi khớp.",
    "Chênh lệch theo báo giá khác chênh lệch hiệu quả tính từ giao dịch đã khớp.",
    "Bước giá và quy định từng sàn ảnh hưởng mức spread quan sát được.",
    "Baseline dùng cửa sổ 10 phiên; mã thiếu độ phủ hoặc 120 bar hợp lệ sẽ chưa đủ mẫu.",
    "Công cụ phục vụ nghiên cứu và quan sát, không phải khuyến nghị hay cam kết giao dịch.",
]
