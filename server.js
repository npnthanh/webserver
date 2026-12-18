const { createServer } = require("http");
const { parse } = require("url");
const next = require("next");
const path = require("path");

const dev = false;
// Chỉ định chính xác thư mục chứa ứng dụng Next.js
const app = next({ 
  dev,
  dir: path.resolve(__dirname)
});

const handle = app.getRequestHandler();

// Passenger truyền socket qua PORT, nếu không có thì mặc định 3000
const port = process.env.PORT || 3000;

app.prepare()
  .then(() => {
    const server = createServer((req, res) => {
      try {
        const parsedUrl = parse(req.url, true);
        // IP của kết nối thật (bảo vệ đăng nhập): luôn ghi đè để người gọi không tự khai được.
        req.headers["x-ems-peer"] = req.socket.remoteAddress || "";
        // Bản tin gateway (POST /api/gateway, hoặc POST / được middleware chuyển về đó): gửi xong ACK thì
        // đóng kết nối luôn, thay cho header "Connection: close" (không còn ghi từ này vào ACK).
        if (req.method === "POST" && (parsedUrl.pathname === "/api/gateway" || parsedUrl.pathname === "/")) {
          res.on("finish", () => {
            if (!req.socket.destroyed) req.socket.end();
          });
        }
        handle(req, res, parsedUrl);
      } catch (err) {
        console.error("Error handling request:", err);
        res.statusCode = 500;
        res.end("Internal Server Error");
      }
    });

    // HOST (VD 127.0.0.1 khi chạy sau nginx): chỉ nghe ở địa chỉ đó. Bỏ qua khi PORT là đường dẫn socket
    // (Passenger trên Hostinger) hoặc không đặt HOST (nghe mọi địa chỉ như trước).
    const host = process.env.HOST && /^\d+$/.test(String(port)) ? process.env.HOST : undefined;
    const ready = (err) => {
      if (err) throw err;
      console.log(`> Ready on ${host ? `${host}:` : "port/socket "}${port}`);
    };
    if (host) server.listen(Number(port), host, ready);
    else server.listen(port, ready);
  })
  .catch((err) => {
    // Bắt lỗi nếu app.prepare() thất bại (ví dụ: thiếu folder .next)
    console.error("Error during app preparation:", err);
    process.exit(1);
  });