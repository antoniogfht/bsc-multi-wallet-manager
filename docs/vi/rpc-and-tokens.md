# Chọn mạng, cấu hình RPC và tìm token

## Chọn mạng

Bấm tên mạng trong khung **Mạng lưới** ở **Dashboard**. Mọi trang khác sẽ hiện theo mạng đó: số dư, token, số dư Master Gas Wallet, cài đặt gas và các đợt chuyển mới. Khi đang chạy một đợt thì không đổi mạng được.

Ví dùng chung cho mọi mạng. Lần đầu mở một mạng, ứng dụng tự đọc số dư của tất cả ví trên mạng đó.

### Tự thêm mạng

1. Bấm **Thêm mạng** ở Dashboard.
2. **Chỉ với bản web:** cho phép dùng mạng riêng, trang sẽ tải lại. Từ lúc đó trang được phép kết nối tới mọi địa chỉ https, thay vì chỉ một danh sách máy chủ cố định. Bạn tắt lại được trong Cài đặt.
3. Tìm mạng theo tên, coin hoặc chain ID, hoặc dán **RPC URL** rồi bấm **Kiểm tra**. Ứng dụng đọc chain ID, giá gas và tự nhận ra cách mạng thu phí.
4. So tên, ký hiệu coin và trang tra cứu với trang chính thức của mạng, rồi bấm **Thêm và dùng mạng này**.

| Thông báo | Ý nghĩa |
| --- | --- |
| RPC này là của mạng …, đã có trong danh sách | Chọn mạng đó ở Dashboard. Muốn dùng RPC này cho nó thì nhập trong Cài đặt |
| Chain ID … không có trong danh sách mạng công khai | Mạng riêng, mạng rất mới, hoặc RPC không đúng như tên gọi. Chỉ tiếp tục khi bạn biết rõ |
| Mạng này tính phí theo cách ứng dụng không dự đoán được | Chưa hỗ trợ, ví dụ Mantle và ZKsync Era |
| Không kết nối được RPC này | RPC đang lỗi, hoặc không nhận yêu cầu từ trang web (với bản web) |

Hãy thử một ví với số tiền nhỏ trước. Cách tính phí đã được so với giao dịch thật trên các mạng có sẵn và khoảng 20 mạng khác, không phải mọi mạng trong danh sách.

**Gỡ mạng này** ở Dashboard chỉ gỡ mục đó trong ứng dụng. Tài sản và lịch sử vẫn còn. Mạng còn đợt chuyển chưa xong thì không gỡ được.

### Mạng thử nghiệm

Bản Windows có thêm **BNB Smart Chain Testnet** và **Ethereum Sepolia**. Lấy coin thử miễn phí từ faucet chính thức. Bản web không có sẵn mạng thử nghiệm, nhưng bạn tự thêm được.

## RPC

RPC là cổng để đọc và gửi dữ liệu lên một mạng. Mỗi mạng có sẵn trong ứng dụng đi kèm từ 2 đến 4 RPC công khai, ứng dụng tự chuyển sang cái khác khi một cái lỗi. Dùng vài chục ví thì không cần cấu hình gì.

Nên thêm RPC riêng khi quản lý hàng trăm ví, hoặc hay gặp lỗi quá giới hạn:

1. Đăng ký một nhà cung cấp có hỗ trợ mạng đó và lấy URL `https://…`.
2. Chọn mạng ở Dashboard, vào **Cài đặt → Mạng và RPC**, mỗi dòng một URL, tối đa 10.
3. Bấm lưu. Ứng dụng kiểm tra chain ID và từ chối RPC của mạng khác.

Ở bản web, ô này chỉ hiện sau khi bạn cho phép dùng mạng và RPC riêng.

RPC riêng được ưu tiên dùng trước. URL không hiện lại sau khi lưu vì thường chứa API key. Nếu chưa tạo kho mã hóa, RPC riêng và API key mất khi tắt ứng dụng.

| Thông số | Mặc định | Ghi chú |
| --- | --- | --- |
| Giới hạn mỗi RPC | 15 yêu cầu/giây | Giảm nếu bị báo quá giới hạn, tăng nếu gói trả phí cho phép |
| Chờ RPC tối đa | 12.000 mili giây | |
| Dùng thêm RPC công khai khi RPC riêng lỗi | Bật | Tắt nếu chỉ muốn lộ địa chỉ ví cho một nhà cung cấp |
| Số ví song song | 3 | RPC công khai nên để từ 3 đến 5 |
| Số block xác nhận | 2 đến 5, tùy mạng | Tăng khi chuyển số tiền lớn |

## Tìm token trong ví

Trang **Danh mục token** liệt kê mọi token đang có trong ví, kể cả token không có giá. Với BNB Smart Chain và Ethereum thì không cần API key.

Muốn xem một ví cụ thể: chọn **Theo ví** rồi dán địa chỉ ví vào ô tìm kiếm.

Blockchain không có sẵn danh sách "ví này giữ những token nào", nên ứng dụng kết hợp nhiều nguồn:

| Nguồn | Cần API key | Tìm được |
| --- | --- | --- |
| Binplorer (BNB Smart Chain), Ethplorer (Ethereum) | Không | Mọi token của ví, tối đa 100 token mỗi ví |
| Binance Web3 (BNB Smart Chain, bản web không có) | Không | Token có giá, không giới hạn số lượng |
| Danh sách PancakeSwap, Uniswap hoặc CoinGecko | Không | Các token có trong danh sách của mạng đó |
| Danh sách mặc định | Không | Từ 2 đến 9 token phổ biến cho mỗi mạng có sẵn, như USDT, USDC, WETH |
| Token tự thêm | Không | Bất kỳ contract token nào bạn dán vào |
| API key riêng | Có | Mọi token, nhanh hơn. Xem bảng dưới |

| Mạng | Liệt kê đủ miễn phí | Với API key riêng |
| --- | --- | --- |
| BNB Smart Chain | Có | Binplorer, Moralis, Ankr, NodeReal |
| Ethereum | Có | Ethplorer (chung key với Binplorer), Moralis, Ankr |
| Base, Arbitrum One, OP Mainnet, Polygon, Avalanche, Linea, Gnosis | Không, chỉ theo danh sách token | Moralis, Ankr |
| Scroll | Không, chỉ theo danh sách token | Ankr |
| opBNB, Celo, Sonic | Không, chỉ theo danh sách token | Không có |
| Mạng bạn tự thêm | Không, hãy thêm token bằng contract address | Không có |

Các nguồn này chỉ cho biết *contract nào cần kiểm tra*. Số dư luôn được đọc lại trực tiếp từ blockchain.

### Giới hạn của nguồn miễn phí

Binplorer và Ethplorer cho dùng chung một khóa công khai với hạn mức 20 ví mỗi phút, 100 ví mỗi giờ, 1.000 ví mỗi ngày và 3.000 ví mỗi tuần. Ứng dụng tự giữ đúng nhịp này:

- **Trên 20 ví:** lượt quét tạm chờ giữa chừng. Token hiện dần theo từng ví.
- **Trên 100 ví:** ứng dụng dừng và báo còn bao nhiêu ví. Bấm **Quét token** lại sau khoảng thời gian được báo, nó làm tiếp từ những ví chưa kiểm tra.
- **Ví có từ 100 token:** trang danh mục báo danh sách có thể chưa đủ.

Để bỏ các giới hạn trên, đăng ký một API key miễn phí tại [ethplorer.io](https://ethplorer.io) rồi nhập vào **Cài đặt → Tìm token trong ví → Binplorer**. Theo tài liệu của họ, key riêng cho 10 yêu cầu mỗi giây và tới 1.000 token mỗi ví.

Không muốn gửi địa chỉ ví cho các bên này thì tắt **Liệt kê mọi token qua nguồn dữ liệu bên ngoài** ở cùng mục. Khi đó ứng dụng chỉ thấy token trong danh sách có sẵn và token bạn tự thêm.

> Nguồn miễn phí đã thử với dữ liệu thật. Phần dùng API key riêng mới được kiểm thử bằng phản hồi giả lập. Sau khi nhập key, hãy bấm **Quét token** và xem có cảnh báo nào không.

### Làm mới và quét

- **Làm mới số dư:** đọc lại các token đã biết. Nhanh.
- **Quét token:** tìm thêm token rồi đọc số dư. Chậm hơn. Tự chạy khi import ví mới.
- **Tự làm mới:** Cài đặt → Tự làm mới số dư. Mặc định tắt.

### Token lạ

Trên Polygon và Celo, coin của mạng cũng có một contract giống token. Ứng dụng không nhận nó làm token, vì chuyển nó đi là chuyển luôn phần coin cần để trả phí. Hãy chuyển coin theo cách thông thường.

Token có tên chứa đường link hoặc lời mời nhận thưởng bị gắn cảnh báo. Bạn có thể ẩn chúng. Đừng mở link và đừng cố chuyển đi.
