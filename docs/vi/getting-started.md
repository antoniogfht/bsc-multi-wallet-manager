# EVM Multi-Wallet Manager: hướng dẫn tiếng Việt

Đây là bản tiếng Việt của phần hướng dẫn sử dụng. Các tài liệu pháp lý, bảo mật và quyền riêng tư chỉ có bản tiếng Anh: [LICENSE](../../LICENSE), [DISCLAIMER.md](../../DISCLAIMER.md), [SECURITY.md](../../SECURITY.md), [PRIVACY.md](../../PRIVACY.md).

Ứng dụng chạy ngay trên máy Windows của bạn để quản lý nhiều ví trên các mạng EVM như Ethereum, BNB Smart Chain, Base, Arbitrum: xem số dư, gom token từ nhiều ví về một ví, tự cấp phí gas rồi thu hồi phần dư. Trước phiên bản 2, ứng dụng tên là BSC Multi-Wallet Manager.

Dự án không có máy chủ riêng và không thu thập dữ liệu của bạn. Private key chỉ được dùng để ký ngay trên máy bạn. Địa chỉ ví và giao dịch đã ký thì phải gửi tới RPC, còn nguồn dữ liệu token nhận địa chỉ ví.

> **Đọc trước khi dùng tiền thật:** phần mềm miễn phí theo giấy phép MIT, không có bảo hành, bạn tự chịu rủi ro khi dùng. Giao dịch blockchain không thể đảo ngược. Test tự động chỉ chạy trên chuỗi giả lập và mã nguồn chưa được đơn vị độc lập kiểm toán. Hãy làm quen bằng `DEMO.bat`, sau đó thử trên mạng thử nghiệm, rồi thử 1 ví với số tiền nhỏ. Làm lại như vậy với mỗi mạng mới.

## Bản web

Mở <https://evm-wallet-manager.pages.dev/app/>, không cần tải hay cài gì. Bản web chạy trên **mạng thật**, nên mọi giao dịch đều dùng tài sản thật.

- Bản web có sẵn 13 mạng chính. Muốn tự thêm mạng khác, bạn phải cho phép trang kết nối tới máy chủ ngoài danh sách cố định. Xem [Chọn mạng](rpc-and-tokens.md#tự-thêm-mạng).
- Bản web đã được thử trên chuỗi giả lập, chưa thử bằng tiền thật. Hãy bắt đầu với một ví và số tiền nhỏ.
- Hãy kiểm tra thanh địa chỉ trước khi nhập private key. Địa chỉ cũ `bsc-wallet-manager.pages.dev/app/` cũng của dự án này và vẫn mở cho người đã lưu ví ở đó. Ví không tự chuyển sang địa chỉ mới, bạn cần import lại.
- Private key và dữ liệu nằm trong trình duyệt của bạn, trang web không nhận được. Xóa dữ liệu trình duyệt là mất danh sách ví, lịch sử và kho mã hóa.
- Mỗi lần chỉ mở được một tab. Giữ tab mở khi đang chuyển. Nếu lỡ đóng, hãy mở lại trang, nạp lại khóa rồi bấm **Resume**.
- Bản Windows an toàn hơn, vì mã không bị tải lại mỗi lần mở.

Phần dưới đây là cách dùng bản Windows. Giao diện hai bản giống nhau.

## Bắt đầu

| Việc cần làm | Cách làm |
| --- | --- |
| Mở ứng dụng | Nhấp đúp `START.bat`. Chrome tự mở `http://localhost:3000` |
| Tắt ứng dụng | Nhấp đúp `STOP.bat` |
| Dùng thử, không có tiền thật | Nhấp đúp `DEMO.bat`, địa chỉ là `http://localhost:3100` |

Yêu cầu: Windows 11, Node.js 24 trở lên. Nếu máy chưa có Node.js, `START.bat` sẽ hiện hướng dẫn cài. Lần chạy đầu cần Internet và mất khoảng một phút để cài thư viện.

Nếu port 3000 đang bận, ứng dụng tự chuyển sang 3001, 3002… và mở đúng địa chỉ mới. Đóng tab Chrome **không** tắt ứng dụng, hãy dùng `STOP.bat`.

## Dùng lần đầu

1. **Dùng thử với `DEMO.bat`.** Cửa sổ lệnh in ra đường dẫn file ví mẫu, file khóa Master Gas Wallet và địa chỉ đích gợi ý. Đi hết một vòng: import ví, đặt Master Gas Wallet, chuyển token. Nhấn Ctrl+C để dừng (nếu Windows hỏi `Terminate batch job`, gõ `Y`), dữ liệu demo sẽ tự xóa.
2. **Mở bản thật bằng `START.bat`.** Mặc định là BNB Smart Chain. Chọn mạng khác, hoặc tự thêm mạng, ngay ở Dashboard. Xem [Chọn mạng](rpc-and-tokens.md#chọn-mạng).
3. **Import ví nguồn** ở trang Quản lý ví. Xem [Import nhiều ví](import-wallets.md).
4. **Đặt Master Gas Wallet** ở trang Gas Manager. Nên dùng ví riêng, chỉ nạp đủ coin trả gas trên từng mạng bạn dùng. Xem [Cấp gas và thu hồi](gas-funding-and-sweep.md).
5. **Chuyển token** ở trang Chuyển hàng loạt. Xem [Chuyển token hàng loạt](batch-transfer.md).

Mặc định private key chỉ nằm trong RAM và mất khi tắt ứng dụng. Muốn dùng lại lần sau, hãy tạo **kho mã hóa** trong Cài đặt → Bảo mật.

## Các trang

| Trang | Chức năng |
| --- | --- |
| Dashboard | Chọn mạng và tự thêm mạng, tổng số ví, coin, giá trị token, giao dịch đang chờ và thất bại |
| Quản lý ví | Import, xóa, xóa hàng loạt, tìm kiếm, sao chép, xuất CSV, làm mới |
| Danh mục token | Coin và token theo token hoặc theo ví, thêm token tùy chỉnh, xuất CSV và Excel |
| Chuyển hàng loạt | Chọn coin hoặc token, ví nguồn, ví đích, chế độ chuyển, xem trước, xác nhận |
| Gas Manager | Master Gas Wallet, dự phòng, trần giá gas, thu hồi coin riêng |
| Lịch sử giao dịch | Từng đợt và từng giao dịch, link trang tra cứu, xuất CSV |
| Cài đặt | RPC của mạng đang chọn, API key, số luồng, kho mã hóa, tự khóa |

## Đổi ngôn ngữ

Ứng dụng luôn mở bằng tiếng Anh. Bấm nút **Language** (EN / VI) ngay dưới Settings ở cột bên trái để chuyển qua lại giữa tiếng Việt và tiếng Anh. Đổi được bất cứ lúc nào, kể cả khi đang nhập dở hoặc đang chạy giao dịch. Lựa chọn được giữ khi tab còn mở, kể cả sau khi tải lại trang. Lần mở ứng dụng kế tiếp lại bắt đầu bằng tiếng Anh.

- File CSV và Excel dùng ngôn ngữ đang chọn cho tiêu đề cột, loại giao dịch và câu lỗi.
- Để xóa kho mã hóa, gõ `DELETE VAULT` ở bản tiếng Anh hoặc `XOA KHO` ở bản tiếng Việt.
- Cửa sổ dòng lệnh của START.bat, STOP.bat, DEMO.bat chỉ có tiếng Anh.
- Tên nút và tên trang trong tài liệu này là tên hiện trên ứng dụng sau khi bạn chuyển sang tiếng Việt.

## Tài liệu

- [Import nhiều ví](import-wallets.md)
- [Chuyển token hàng loạt](batch-transfer.md)
- [Cấp gas và thu hồi](gas-funding-and-sweep.md)
- [Chọn mạng, cấu hình RPC và tìm token](rpc-and-tokens.md)
- [Bảo mật (tiếng Anh)](../../SECURITY.md)

## Cấu hình bằng file .env (không bắt buộc)

Mọi thứ đều chỉnh được trong giao diện. Nếu muốn dùng file, sao chép `.env.example` thành `.env`, sửa rồi khởi động lại. Giá trị nhập trong giao diện được ưu tiên hơn file. Lưu ý `.env` là file văn bản thường: API key đặt ở đó **không** được mã hóa, và đừng bao giờ ghi private key vào đó.

## Giới hạn đã biết

- **API key riêng chưa được thử thật.** Phần dùng key của Binplorer, Moralis, Ankr, NodeReal viết theo tài liệu của họ và chỉ kiểm thử bằng phản hồi giả lập. Nếu một nhà cung cấp lỗi, ứng dụng báo cảnh báo và vẫn chạy bằng nguồn còn lại.
- **Liệt kê đủ token mà không cần API key** chỉ có trên BNB Smart Chain và Ethereum. Ở mạng khác, ứng dụng dò theo danh sách token công khai và token bạn tự thêm.
- **Vài mạng còn sót lại một ít coin trong ví sau khi thu hồi:** Base, OP Mainnet, opBNB, Scroll, Arbitrum One.
- **Không có bridge và swap.** Tài sản ở mạng nào thì nằm nguyên mạng đó.
- **Tìm token miễn phí có hạn mức:** 100 ví mỗi giờ và 100 token mỗi ví. Vượt mức thì ứng dụng báo rõ. Một API key Binplorer miễn phí nâng giới hạn này. Xem [Tìm token trong ví](rpc-and-tokens.md#tìm-token-trong-ví).
- **Chưa có tăng phí hay thay thế giao dịch bị kẹt.** Giao dịch chờ lâu được giữ ở trạng thái Pending và theo dõi nền.
- **Token tính phí khi chuyển:** ví đích nhận ít hơn số gửi. Ứng dụng hiện số thực nhận sau khi giao dịch xong, không đoán trước ở bản xem trước.
- **Giá USD** lấy từ DefiLlama và DexScreener, chỉ để tham khảo. Token không có giá hiện dấu "—", không tính vào tổng.
- **Mỗi lúc chỉ chạy một đợt giao dịch.** Trong một đợt, nhiều ví chạy song song.
- **Chỉ hỗ trợ private key,** không nhận seed phrase, không hỗ trợ ví cứng.
- Mới chạy thử trên Windows 11 với Node.js 26.15.

## Xử lý sự cố

| Hiện tượng | Cách xử lý |
| --- | --- |
| START.bat báo chưa có Node.js | Cài theo hướng dẫn trên màn hình, **đóng cửa sổ** rồi chạy lại |
| START.bat báo ứng dụng đang chạy nhưng không phản hồi | Chạy `STOP.bat`, rồi `START.bat` |
| Cài thư viện thất bại | Kiểm tra Internet, chạy `STOP.bat`, chạy lại `START.bat` |
| Đợt giao dịch ghi "Bị gián đoạn" | Mở khóa hoặc import lại ví, mở đợt đó và bấm **Tiếp tục** |
| Tất cả RPC báo lỗi | Cài đặt → Mạng và RPC → kiểm tra lại, hoặc thêm RPC riêng |
| "Giá gas mạng vượt trần đã đặt" | Chờ gas giảm, hoặc tăng trần ở Gas Manager |

Nhật ký nằm ở `logs/app.log` (lần chạy trước: `logs/app.previous.log`) và không chứa private key.

**Sao lưu:** tắt ứng dụng rồi chép thư mục `data`. Đây không thay cho bản sao private key của bạn: quên mật khẩu kho là không khôi phục được.

## Dành cho lập trình viên

Xem [README](../../README.md#development) và [CONTRIBUTING.md](../../CONTRIBUTING.md) (tiếng Anh).
