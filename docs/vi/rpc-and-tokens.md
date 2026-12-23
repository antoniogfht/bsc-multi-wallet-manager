# Cấu hình RPC và tìm token

## RPC

RPC là cổng để đọc và gửi dữ liệu lên BSC. Ứng dụng có sẵn 5 RPC công khai cho Mainnet và 2 cho Testnet, tự chuyển sang cái khác khi một cái lỗi. Dùng vài chục ví thì không cần cấu hình gì.

Nên thêm RPC riêng khi quản lý hàng trăm ví, hoặc hay gặp lỗi quá giới hạn:

1. Đăng ký một nhà cung cấp có hỗ trợ BSC và lấy URL `https://…`.
2. Vào **Cài đặt → Mạng và RPC → RPC riêng**, mỗi dòng một URL, tối đa 10.
3. Bấm lưu. Ứng dụng kiểm tra chain ID và từ chối RPC của mạng khác.

RPC riêng được ưu tiên dùng trước. URL không hiện lại sau khi lưu vì thường chứa API key. Nếu chưa tạo kho mã hóa, RPC riêng và API key mất khi tắt ứng dụng.

| Thông số | Mặc định | Ghi chú |
| --- | --- | --- |
| Giới hạn mỗi RPC | 15 yêu cầu/giây | Giảm nếu bị báo quá giới hạn, tăng nếu gói trả phí cho phép |
| Chờ RPC tối đa | 12.000 mili giây | |
| Dùng thêm RPC công khai khi RPC riêng lỗi | Bật | Tắt nếu chỉ muốn lộ địa chỉ ví cho một nhà cung cấp |
| Số ví song song | 3 | RPC công khai nên để từ 3 đến 5 |
| Số block xác nhận | 3 | Tăng khi chuyển số tiền lớn |

### Testnet

Bản web không có Testnet. Trong bản Windows, chọn **BNB Smart Chain Testnet** ở mục Mạng blockchain. Lấy tBNB miễn phí từ faucet chính thức của BNB Chain. Danh mục, số dư và lịch sử của mỗi mạng tách riêng.

## Tìm token trong ví

Trang **Danh mục token** liệt kê mọi token đang có trong ví, giống mục Assets trên BscScan, kể cả token không có giá. Không cần API key.

Muốn xem một ví cụ thể: chọn **Theo ví** rồi dán địa chỉ ví vào ô tìm kiếm.

Blockchain không có sẵn danh sách "ví này giữ những token nào", nên ứng dụng kết hợp nhiều nguồn:

| Nguồn | Cần API key | Tìm được |
| --- | --- | --- |
| Binplorer | Không | Mọi token của ví, tối đa 100 token mỗi ví |
| Binance Web3 (bản web không có) | Không | Token có giá, không giới hạn số lượng |
| Danh sách PancakeSwap | Không | Các token có trong danh sách đó, khoảng vài trăm |
| Danh sách mặc định | Không | USDT, USDC, BUSD, FDUSD, DAI, WBNB, BTCB, ETH, CAKE |
| Token tự thêm | Không | Bất kỳ contract BEP-20 nào bạn dán vào |
| Binplorer, Moralis, Ankr, NodeReal với API key riêng | Có | Mọi token, nhanh hơn |

Các nguồn này chỉ cho biết *contract nào cần kiểm tra*. Số dư luôn được đọc lại trực tiếp từ blockchain. Chúng chỉ dùng cho Mainnet.

### Giới hạn của nguồn miễn phí

Binplorer cho dùng chung một khóa công khai với hạn mức 20 ví mỗi phút, 100 ví mỗi giờ, 1.000 ví mỗi ngày và 3.000 ví mỗi tuần. Ứng dụng tự giữ đúng nhịp này:

- **Trên 20 ví:** lượt quét tạm chờ giữa chừng. Token hiện dần theo từng ví.
- **Trên 100 ví:** ứng dụng dừng và báo còn bao nhiêu ví. Bấm **Quét token** lại sau khoảng thời gian được báo, nó làm tiếp từ những ví chưa kiểm tra.
- **Ví có từ 100 token:** trang danh mục báo danh sách có thể chưa đủ.

Để bỏ các giới hạn trên, đăng ký một API key miễn phí tại [ethplorer.io](https://ethplorer.io) rồi nhập vào **Cài đặt → Tìm token trong ví → Binplorer**. Theo tài liệu của họ, key riêng cho 10 yêu cầu mỗi giây và tới 1.000 token mỗi ví.

Không muốn gửi địa chỉ ví cho các bên này thì tắt **Liệt kê mọi token qua nguồn dữ liệu bên ngoài** ở cùng mục. Khi đó ứng dụng chỉ thấy token trong danh sách có sẵn và token bạn tự thêm.

> Nguồn miễn phí đã thử với dữ liệu BSC thật. Phần dùng API key riêng mới được kiểm thử bằng phản hồi giả lập. Sau khi nhập key, hãy bấm **Quét token** và xem có cảnh báo nào không.

### Làm mới và quét

- **Làm mới số dư:** đọc lại các token đã biết. Nhanh.
- **Quét token:** tìm thêm token rồi đọc số dư. Chậm hơn. Tự chạy khi import ví mới.
- **Tự làm mới:** Cài đặt → Tự làm mới số dư. Mặc định tắt.

### Token lạ

Token có tên chứa đường link hoặc lời mời nhận thưởng bị gắn cảnh báo. Bạn có thể ẩn chúng. Đừng mở link và đừng cố chuyển đi.
