# Giả lập tải gateway (scripts/load-sim.mjs)

Giả lập nhiều gateway bắn dữ liệu đồng hồ cùng lúc (bản tin PM2230 thật, CRC16 đúng) và nhiều người đang xem trang chủ
dự án, rồi in độ trễ, lỗi, tốc độ mỗi 10 giây. Không cần cài thêm gì (Node 18+).

**Chỉ chạy vào máy chủ thử nghiệm.** Giả lập 2000 đồng hồ ghi khoảng 50–60 GB dữ liệu mỗi ngày vào database và có thể
làm chậm hoặc sập máy chủ. Công cụ tự chặn mọi địa chỉ không phải máy này, trừ khi thêm `--i-own-this-server`.

## Mô hình mặc định

- 50 dự án × 20 gateway × 2 đồng hồ = 1000 gateway, 2000 đồng hồ.
- Mỗi gateway gửi 15 giây/lần, mỗi đồng hồ một bản tin, mỗi bản tin một kết nối mới, gửi xong đóng (giống firmware).
  Tổng khoảng 133 bản tin/giây.
- 3% bản tin bị ngắt kết nối giữa chừng (`--drop`), 0,2% chu kỳ gateway mất mạng 8 chu kỳ rồi gửi bù RE=1 (`--offline`).
- 20 người xem trang chủ dự án ngẫu nhiên, tự làm mới 15 giây/lần (`--viewers`).
- Khởi động dần trong 60 giây (`--ramp`) để không dồn hết vào cùng một giây.

## Các bước

```bash
# 1. Tạo dữ liệu nền: dự án SIM-01..SIM-50, đồng hồ serial 900000000.., điểm đo (cần tài khoản Admin)
node scripts/load-sim.mjs seed --base http://127.0.0.1:3005 --user admin_system --pass <mật khẩu>

# 2. Bắn tải qua HTTP (POST /api/gateway), 10 phút
node scripts/load-sim.mjs run --base http://127.0.0.1:3005 --user admin_system --pass <mật khẩu> --duration 600

# 2b. Hoặc qua cầu nối TCP thô (đúng đường gateway SIM đi): chạy scripts/gateway-tcp.mjs trước
node scripts/load-sim.mjs run --tcp 127.0.0.1:3010 --base http://127.0.0.1:3005 --user ... --pass ... --duration 600

# 3. Xoá dữ liệu giả lập: in lệnh SQL rồi chạy trên đúng database đó
node scripts/load-sim.mjs cleanup-sql
```

Tham số khác: `--projects --gateways --meters --interval` (giây) `--duration --ramp --drop --offline --viewers --timeout`
(ms) `--prefix` (mặc định SIM).

Máy chủ đang bật kiểm MAC (Gateway → Xác thực bản tin): thêm `--mac-key <khoá>` để bản tin giả lập có trường MAC như
firmware mới; thiếu khoá thì mọi bản tin bị từ chối (ACK Server=2).

## Đọc kết quả

`gửi 1336 (133.6/s) | ok=1300 ngắt=36 | LỖI ... | trễ p50 10ms p95 23ms p99 30ms max 35ms || người xem: p50 77ms p95 118ms`

- `ok`: server trả ACK Server=1. `S2/S3/S4`: ACK báo lỗi CRC / định dạng / bỏ qua. `ngắt`: do giả lập cố ý ngắt.
- `LỖI`: không nhận được ACK (timeout, mất kết nối, lỗi 5xx): gateway thật sẽ phải gửi lại.
- `trễ`: thời gian từ lúc gửi tới lúc nhận ACK. `người xem`: thời gian tải số liệu trang chủ dự án.
- `đang gửi N (đỉnh M)`: số bản tin đang chờ ACK; tăng mãi là server không theo kịp.
