import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { connection } from "next/server";
import { AppFrame } from "@/components/layout/AppFrame";
import { SiteProvider } from "@/components/site/SiteProvider";
import { Toaster } from "@/components/ui/Toaster";
import { getSiteInfo } from "@/lib/server-site";
import { DEFAULT_FAVICON, assetUrl } from "@/lib/site-settings";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "vietnamese"],
});

/** Tên, logo, favicon do Admin đặt ở Cấu hình website: đọc lúc có người mở trang, không cố định lúc build. */
export async function generateMetadata(): Promise<Metadata> {
  await connection();
  const site = await getSiteInfo();
  return {
    // Mỗi trang đặt tên riêng: "<trang> | <tên website>".
    title: { default: site.title || site.name, template: `%s | ${site.title || site.name}` },
    description: site.description,
    icons: { icon: assetUrl(site, "favicon") || DEFAULT_FAVICON },
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  await connection();
  const site = await getSiteInfo();
  return (
    <html lang="vi" className={`${inter.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className={`${inter.className} h-full overflow-hidden text-ink`}>
        <SiteProvider site={site}>
          <AppFrame>{children}</AppFrame>
          <Toaster />
        </SiteProvider>
      </body>
    </html>
  );
}
