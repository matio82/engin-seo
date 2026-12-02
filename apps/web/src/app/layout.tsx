import type { Metadata } from "next";
import { faDictionary } from "@/i18n/fa";
import "./globals.css";

export const metadata: Metadata = {
  title: faDictionary.appName,
  description: faDictionary.appTagline,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fa" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
