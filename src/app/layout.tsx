import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "振込OCR Ver2.0",
  description: "卒業アルバム振込データ一元管理・検品アプリ",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja">
      <body className="antialiased">{children}</body>
    </html>
  );
}
