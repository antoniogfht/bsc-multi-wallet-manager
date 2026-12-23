# Cấp gas và thu hồi BNB

Chuyển token BEP-20 phải trả phí bằng BNB. Nếu ví nguồn không có BNB, **Master Gas Wallet** cấp đúng phần còn thiếu, rồi nhận lại phần dư.

```text
Master Gas Wallet ──BNB──▶ Ví nguồn ──token──▶ Ví đích
        ▲                     │
        └────── BNB dư ───────┘
```

## Cài đặt Master Gas Wallet

1. Vào **Gas Manager → Đặt Master Gas Wallet**, nhập private key hoặc chọn một ví đã import.
2. Nạp BNB vào địa chỉ Master Gas Wallet. Chỉ nạp đủ dùng, không dùng ví chứa tài sản lớn.
3. Kiểm tra trạng thái **Master Gas Wallet sẵn sàng**.

## Công thức

```text
BNB cần  = (gas chuyển token + gas thu hồi) × giá gas + dự phòng
BNB cấp  = max(0, BNB cần − BNB đang có trong ví)
```

Gas chuyển token được hỏi từ mạng cho **từng ví**, cộng thêm dự phòng gas limit. Giá gas lấy từ mạng, nhân hệ số, và không vượt trần bạn đặt. Mọi phép tính dùng số nguyên wei, không có sai số làm tròn.

Ví dụ với USDT, gas ước tính 46.803, giá gas mạng 0,05 gwei, cài đặt mặc định:

| Bước | Kết quả |
| --- | --- |
| Gas chuyển + 20% dự phòng | 56.164 |
| Cộng gas thu hồi 21.000 | 77.164 |
| Giá gas 0,05 × 110% | 0,055 gwei |
| Phí | 0,00000424 BNB |
| Cộng 15% dự phòng | **0,00000488 BNB** |

Ví đã có 0,000002 BNB thì chỉ được cấp thêm 0,00000288 BNB. Ví đã đủ thì không cấp.

## Thu hồi

Sau khi chuyển token xong, toàn bộ BNB còn lại trừ phí gửi được chuyển về Master Gas Wallet, đưa ví nguồn về **đúng 0 BNB**.

- **Kể cả BNB vốn có sẵn trong ví nguồn.** Muốn giữ lại thì tắt "Tự thu hồi BNB dư về Master Gas Wallet" ở đợt đó.
- Nếu BNB còn lại ít hơn phí gửi, nó nằm lại ví và được ghi rõ.
- Nếu token chuyển thất bại, BNB đã cấp mặc định **ở lại ví nguồn** để Retry không phải cấp lại. Bật "Thu hồi cả khi chuyển token thất bại" nếu muốn khác.

Muốn gom BNB mà không chuyển token: **Gas Manager → Thu hồi BNB từ ví nguồn**, chọn ví, xem trước và xác nhận.

## Khi Master Gas Wallet không đủ BNB

Bản xem trước báo số ví thiếu. Bạn có thể:

- chạy tiếp với những ví đủ điều kiện;
- quay lại để bớt ví;
- nạp thêm BNB rồi tạo lại bản xem trước;
- hủy.

Master Gas Wallet không bao giờ bị dùng xuống dưới **mức BNB tối thiểu giữ lại**.

## Các thông số

| Thông số | Mặc định | Khi nào nên đổi |
| --- | --- | --- |
| Mức BNB tối thiểu giữ lại ở Master Gas Wallet | 0,001 BNB | Tùy bạn |
| Dự phòng BNB | 15% | Tăng khi giá gas biến động mạnh |
| Dự phòng gas limit | 20% | Tăng nếu token hay lỗi hết gas |
| Giá gas so với mạng | 110% | Tăng để xác nhận nhanh hơn |
| Giá gas tối thiểu | 0,05 gwei | Hạ nếu mạng BSC giảm mức phí sàn |
| Giá gas tối đa | 5 gwei | Vượt mức này thì ứng dụng dừng, không gửi |

Phần dự phòng không mất: nó quay về Master Gas Wallet ở bước thu hồi. Chi phí thật chỉ là phí mạng của tối đa ba giao dịch mỗi ví.
