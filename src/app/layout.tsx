import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "振込情報抽出アプリ",
  description: "銀行振込用紙から情報を抽出するアプリ",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`antialiased`}
      >{children}
      </body>
    </html >
  );
}
