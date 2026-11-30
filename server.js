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

    server.listen(port, (err) => {
      if (err) throw err;
      console.log(`> Ready on port/socket ${port}`);
    });
  })
  .catch((err) => {
    // Bắt lỗi nếu app.prepare() thất bại (ví dụ: thiếu folder .next)
    console.error("Error during app preparation:", err);
    process.exit(1);
  });