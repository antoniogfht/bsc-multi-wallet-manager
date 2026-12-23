# Cấp gas và thu hồi

Chuyển token phải trả phí bằng coin của mạng: BNB trên BNB Smart Chain, ETH trên Ethereum, Base hoặc Arbitrum One, POL trên Polygon. Nếu ví nguồn không có coin đó, **Master Gas Wallet** cấp đúng phần còn thiếu, rồi nhận lại phần dư.

```text
Master Gas Wallet ──coin──▶ Ví nguồn ──token──▶ Ví đích
        ▲                      │
        └────── coin dư ───────┘
```

## Cài đặt Master Gas Wallet

1. Vào **Gas Manager → Đặt Master Gas Wallet**, nhập private key hoặc chọn một ví đã import.
2. Nạp coin vào địa chỉ Master Gas Wallet **trên từng mạng bạn dùng**. Địa chỉ ở mạng nào cũng giống nhau, nhưng số dư thì tách riêng. Chỉ nạp đủ dùng, không dùng ví chứa tài sản lớn.
3. Kiểm tra trạng thái **Master Gas Wallet sẵn sàng**.

## Công thức

```text
coin cần  = (gas chuyển token + gas thu hồi) × giá gas + phí layer 1 + dự phòng
coin cấp  = max(0, coin cần − coin đang có trong ví)
```

Gas chuyển token được hỏi từ mạng cho **từng ví**, cộng thêm dự phòng gas limit. Giá gas lấy từ mạng, nhân hệ số, và không vượt trần bạn đặt. Mọi phép tính dùng số nguyên wei, không có sai số làm tròn.

Ví dụ với USDT trên BNB Smart Chain, gas ước tính 46.803, giá gas mạng 0,05 gwei, cài đặt mặc định:

| Bước | Kết quả |
| --- | --- |
| Gas chuyển + 20% dự phòng | 56.164 |
| Cộng gas thu hồi 21.000 | 77.164 |
| Giá gas 0,05 × 110% | 0,055 gwei |
| Phí | 0,00000424 BNB |
| Cộng 15% dự phòng | **0,00000488 BNB** |

Ví đã có 0,000002 BNB thì chỉ được cấp thêm 0,00000288 BNB. Ví đã đủ thì không cấp.

## Khác nhau giữa các mạng

| Mạng | Điểm khác |
| --- | --- |
| BNB Smart Chain, Ethereum, Polygon, Avalanche, Linea, Gnosis, Celo, Sonic | Phí là gas × giá gas. Thu hồi xong ví về đúng 0 |
| Base, OP Mainnet, opBNB, Scroll | Mạng thu thêm phí lưu giao dịch lên layer 1. Ứng dụng hỏi một contract của mạng để dự đoán và cộng thêm 30%. Phần không dùng tới nằm lại trong ví |
| Arbitrum One | Gas của một lần chuyển coin thay đổi theo từng block. Ứng dụng hỏi mạng và cộng thêm ít nhất 20%. Phần không dùng tới nằm lại trong ví |
| Mạng bạn tự thêm | Ứng dụng tự nhận ra mạng đó theo cách nào ở trên |

Phần nằm lại thường đáng giá ít hơn nhiều so với 1 cent. Dashboard có ghi chú khi mạng đang chọn thuộc loại này.

**Ví chưa từng dùng.** Trước đây chuyển coin tới ví mới ở mạng nào cũng tốn 21.000 gas. Quy tắc mới của Ethereum tăng mức này. Trên Ethereum Sepolia, nơi quy tắc đã có hiệu lực, mức đo được vào tháng 12/2026 là khoảng 204.600 gas. Ứng dụng hỏi mạng cho từng ví cần cấp, nên bản xem trước luôn đúng phí, cả trước và sau thay đổi như vậy.

## Thu hồi

Sau khi chuyển token xong, toàn bộ coin còn lại trừ phí gửi được chuyển về Master Gas Wallet.

- **Kể cả coin vốn có sẵn trong ví nguồn.** Muốn giữ lại thì tắt "Tự thu hồi … dư về Master Gas Wallet" ở đợt đó.
- Nếu số còn lại ít hơn phí gửi, nó nằm lại ví và được ghi rõ.
- Nếu token chuyển thất bại, coin đã cấp mặc định **ở lại ví nguồn** để Retry không phải cấp lại. Bật "Thu hồi cả khi chuyển token thất bại" nếu muốn khác.

Muốn gom coin mà không chuyển token: **Gas Manager → Thu hồi … từ ví nguồn**, chọn ví, xem trước và xác nhận.

## Khi Master Gas Wallet không đủ coin

Bản xem trước báo số ví thiếu. Bạn có thể:

- chạy tiếp với những ví đủ điều kiện;
- quay lại để bớt ví;
- nạp thêm coin rồi tạo lại bản xem trước;
- hủy.

Master Gas Wallet không bao giờ bị dùng xuống dưới **mức tối thiểu giữ lại**.

## Các thông số

Mỗi mạng có cài đặt riêng. Bảng này là mặc định của BNB Smart Chain.

| Thông số | Mặc định | Khi nào nên đổi |
| --- | --- | --- |
| Mức tối thiểu giữ lại ở Master Gas Wallet | 0,001 BNB | Tùy bạn |
| Dự phòng coin | 15% | Tăng khi giá gas biến động mạnh |
| Dự phòng gas limit | 20% | Tăng nếu token hay lỗi hết gas |
| Giá gas so với mạng | 110% | Tăng để xác nhận nhanh hơn |
| Giá gas tối thiểu | 0,05 gwei | Hạ nếu mạng giảm mức phí sàn |
| Giá gas tối đa | 5 gwei | Vượt mức này thì ứng dụng dừng, không gửi |

Với mạng bạn tự thêm, giá gas tối đa bằng 20 lần giá lúc thêm và không dưới 1 gwei. Hãy chỉnh lại nếu mạng đông hơn.

Phần dự phòng không mất: nó quay về Master Gas Wallet ở bước thu hồi. Chi phí thật chỉ là phí mạng của tối đa ba giao dịch mỗi ví.
