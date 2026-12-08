import type { Metadata } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans, Vazirmatn } from "next/font/google";
import Script from "next/script";
import { ThemeProvider } from "@/components/ui/ThemeProvider";
import { faDictionary } from "@/i18n/fa";
import "./globals.css";

const vazirmatn = Vazirmatn({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-fa",
  display: "swap",
});

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  variable: "--font-latin",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: `${faDictionary.brandName} | ${faDictionary.appName}`,
  description: faDictionary.appTagline,
};

const THEME_INIT_SCRIPT = `(function(){try{var k="seo-engin-theme";var s=localStorage.getItem(k);var t=(s==="light"||s==="dark")?s:(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.setAttribute("data-theme",t);}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="fa"
      dir="rtl"
      suppressHydrationWarning
      className={`${vazirmatn.variable} ${plusJakarta.variable} ${jetbrainsMono.variable}`}
    >
      <body>
        <Script id="seo-engin-theme-init" strategy="beforeInteractive">
          {THEME_INIT_SCRIPT}
        </Script>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
