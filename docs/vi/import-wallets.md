# Import nhiều ví

Trang **Quản lý ví → Import ví**.

## Cách làm

1. Dán danh sách private key, hoặc bấm **Chọn file TXT / CSV** (tối đa 1 MB).
2. Bấm **Kiểm tra**. Ứng dụng tính địa chỉ từ từng khóa, báo dòng lỗi và dòng trùng. Chưa có gì được lưu.
3. **So các địa chỉ hiện ra với ví của bạn.** Đây là cách chắc chắn nhất để biết mình không dán nhầm khóa.
4. Bấm **Import … ví**.
5. Bấm **Quét token mới** để tìm token trong ví.

Ví chỉ cần import một lần là hiện ở mọi mạng, vì một private key có cùng địa chỉ trên tất cả mạng EVM.

Khóa được che trong ô nhập và không bao giờ hiện lại sau khi import.

## Định dạng

TXT, mỗi dòng một khóa, có hoặc không có `0x`:

```text
0x<64 ký tự hex>
<64 ký tự hex>
```

CSV, có thể thêm nhãn và địa chỉ, thứ tự cột tùy ý, ngăn cách bằng dấu phẩy, chấm phẩy hoặc tab:

```text
private_key,label,address
0x<64 ký tự hex>,Ví marketing,0x<địa chỉ ví>
0x<64 ký tự hex>,Ví dự phòng,
```

Nên có cột địa chỉ: nếu địa chỉ không khớp với khóa, dòng đó bị từ chối. Mỗi lần import tối đa 5.000 dòng.

## Những gì bị từ chối

| Thông báo | Ý nghĩa |
| --- | --- |
| Đây là địa chỉ ví, không phải private key | Bạn dán nhầm cột địa chỉ |
| Trông giống seed phrase | Ứng dụng không nhận seed phrase |
| Dòng này có chứa seed phrase | Một cột có seed phrase. Hãy xóa nó khỏi file, ứng dụng không cần tới |
| Private key phải có đúng 64 ký tự hex | Khóa bị thiếu hoặc thừa ký tự |
| Địa chỉ ghi trong dòng không khớp với private key | Sai khóa hoặc sai địa chỉ |
| Đây là private key công khai/dễ đoán | Khóa mẫu ai cũng biết, nạp tiền vào sẽ mất |
| Bỏ qua … khóa trùng lặp | Khóa lặp lại trong danh sách, hoặc ví đã có khóa |

Dòng lỗi không chặn các dòng hợp lệ.

## Dùng lại danh sách ví lần sau

- **Mặc định:** khóa chỉ ở trong RAM. Tắt ứng dụng hoặc khóa ví là mất, danh sách địa chỉ vẫn còn. Import lại cùng file thì khóa tự gắn vào đúng ví, nhãn và lịch sử giữ nguyên.
- **Kho mã hóa:** Cài đặt → Bảo mật → **Tạo kho mã hóa**, đặt mật khẩu từ 10 ký tự. Lần sau chỉ cần nhập mật khẩu. Quên mật khẩu thì phải import lại từ bản sao của bạn.

## Sau khi import

- Bấm tiêu đề cột để sắp xếp; tìm theo địa chỉ hoặc nhãn; lọc ví đang giữ một token.
- Chọn nhiều ví để sao chép địa chỉ hoặc xóa hàng loạt. Xóa ví chỉ gỡ khỏi ứng dụng, tài sản trên blockchain không đổi, nhưng hãy chắc chắn bạn còn bản sao khóa.
- **Xuất CSV** chỉ có địa chỉ và số dư, không có private key.
- Xóa file TXT/CSV chứa khóa khi không cần nữa.
