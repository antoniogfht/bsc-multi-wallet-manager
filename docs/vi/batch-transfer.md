# Chuyển token hàng loạt

Trang **Chuyển hàng loạt**: gom BNB hoặc một token BEP-20 từ nhiều ví nguồn về một ví đích.

## Cách làm

1. **Chọn BNB hoặc token** đang có trong ví, hoặc dán contract address rồi bấm **Dùng**.
2. **Chọn ví nguồn.** Danh sách chỉ hiện ví đang giữ loại tài sản đó.
3. **Nhập ví đích** và chọn chế độ chuyển.
4. **Kiểm tra phần Gas** (chỉ khi chuyển token): tự cấp BNB và tự thu hồi. Xem [Cấp gas và thu hồi BNB](gas-funding-and-sweep.md).
5. **Xem bản xem trước:** từng ví, số lượng, phí, BNB sẽ cấp, và lý do những ví bị bỏ qua.
6. Bấm **Tiếp tục**, gõ 6 ký tự cuối của ví đích để xác nhận.

Trước bước 6 chưa có gì được gửi lên blockchain. Bản xem trước hết hạn sau 15 phút vì số dư và giá gas thay đổi.

## Chế độ chuyển

| Chế độ | Kết quả |
| --- | --- |
| Toàn bộ số dư | Chuyển hết token trong từng ví |
| Số lượng cố định | Mỗi ví chuyển cùng một số lượng; ví không đủ bị bỏ qua |
| Chỉ ví vượt mức tối thiểu | Chuyển hết token ở những ví có số dư **lớn hơn** mức đặt |

Ứng dụng đọc lại số dư ngay trước khi gửi. Ở chế độ chuyển hết, số thực chuyển là số dư tại thời điểm đó.

## Gom BNB

Chọn **BNB** ở ô đầu tiên, hoặc bấm nút chuyển ở dòng BNB trong Danh mục token. Ví dụ 10 ví có BNB đều gom được về 1 ví đích trong một đợt.

- Mỗi ví tự trả phí bằng BNB của chính nó. Không cần Master Gas Wallet, không cấp gas, không thu hồi.
- **Toàn bộ số dư:** ví đích nhận số dư trừ phí gas, ví nguồn về đúng 0. Nếu ví đích là smart contract thì ví nguồn có thể còn lại một ít.
- **Số lượng cố định:** phí gas tính thêm bên ngoài. Ví không đủ cả hai khoản bị bỏ qua.
- Ví có ít BNB hơn phí gas bị bỏ qua, lý do hiện ở bản xem trước.
- **Master Gas Wallet không được chọn sẵn,** vì chuyển hết thì không còn BNB để cấp gas. Muốn lấy cả Master Gas Wallet thì tự tích chọn.

Khác với **Thu hồi BNB** ở Gas Manager: chức năng đó chỉ gửi về Master Gas Wallet, còn ở đây bạn chọn ví đích tùy ý.

## Trạng thái từng ví

| Trạng thái | Ý nghĩa | Bạn cần làm gì |
| --- | --- | --- |
| Chờ đến lượt, Processing | Đang trong hàng đợi hoặc đang chạy | Chờ |
| Completed | Xong mọi bước | Không cần làm gì |
| Failed | Có bước thất bại, lý do ghi bên dưới | Xem lý do, bấm **Retry** |
| Pending | Đã gửi, mạng chưa xác nhận | Chờ. Ứng dụng tiếp tục theo dõi nền |
| Skipped | Không có gì để chuyển | Không cần làm gì |
| Cancelled | Dừng theo lệnh Cancel | Lý do cho biết token đã đi hay chưa |
| Cần kiểm tra | Không xác định được kết quả | Mở ví trên BscScan, kiểm tra rồi mới bấm **Đã kiểm tra** |

## Cancel, Retry, Tiếp tục

- **Cancel** dừng trước bước kế tiếp. Giao dịch đã gửi lên mạng không thu lại được, ứng dụng vẫn theo dõi tới khi có kết quả.
- **Retry** chạy lại ví lỗi. Bước đã thành công không bị làm lại: token đã chuyển thì không chuyển lần hai.
- **Tiếp tục** dùng cho đợt "Bị gián đoạn" do khóa ví, tắt ứng dụng, mất điện. Ứng dụng đối chiếu với blockchain trước, rồi chỉ làm phần còn lại. Nó không bao giờ tự chạy tiếp khi bạn chưa bấm.

Nếu đang dùng phiên tạm (không có kho mã hóa), hãy import lại ví nguồn và Master Gas Wallet trước khi bấm Tiếp tục.

## Lỗi thường gặp

| Lý do | Cách xử lý |
| --- | --- |
| Giao dịch bị contract từ chối (revert) | Token chặn chuyển, bị khóa, hoặc ví bị chặn. Thử lại thường vẫn lỗi và tốn gas |
| Không đủ BNB trả gas | Bật tự cấp BNB, hoặc nạp BNB vào ví |
| Master Gas Wallet không đủ BNB để cấp gas cho ví này | Nạp thêm vào Master Gas Wallet, hoặc chọn ít ví hơn |
| BNB vừa cấp đã bị chuyển khỏi ví ngay lập tức | Khóa của ví đó nhiều khả năng đã lộ. Ngừng dùng ví |
| RPC quá giới hạn | Giảm số ví song song, hoặc thêm RPC riêng |
