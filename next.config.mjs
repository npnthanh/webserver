/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    cpus: 2,
    workerThreads: false,
  },
  // Trình duyệt / công cụ hỏi thẳng /favicon.ico: trả favicon đã cấu hình.
  async rewrites() {
    return [{ source: "/favicon.ico", destination: "/api/site/favicon" }];
  },
};

export default nextConfig;


