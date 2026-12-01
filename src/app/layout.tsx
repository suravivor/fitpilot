import type { Metadata, Viewport } from "next";
import "./globals.css";
import { getViewer } from "@/lib/viewer";
import { getDb } from "@/lib/cf";
import { dirFor } from "@/i18n";
import SwRegister from "@/components/SwRegister";
import { ToastHost } from "@/components/ui/Toast";

export const runtime = "edge";

// Plain stylesheet link (not next/font/google) so the build doesn't need
// to reach Google Fonts — only the visitor's browser does.
const FONTS_URL = "https://fonts.googleapis.com/css2?family=Karantina:wght@400;700&family=Rubik:wght@400;500;600;700;800&display=swap";

export const metadata: Metadata = {
  title: "FitPilot — המאמן האישי שלך",
  description: "FitPilot: מאמן כושר ותזונה אישי מבוסס AI",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "FitPilot", statusBarStyle: "default" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F4F7F5" },
    { media: "(prefers-color-scheme: dark)", color: "#0F1714" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const viewer = await getViewer().catch(() => null);
  const locale = viewer?.locale ?? "he";
  let theme = "system";
  if (viewer) {
    const row = await getDb()
      .prepare(`SELECT theme FROM user_settings WHERE user_id = ?`)
      .bind(viewer.userId)
      .first<{ theme: string }>()
      .catch(() => null);
    if (row?.theme === "light" || row?.theme === "dark") theme = row.theme;
  }

  return (
    <html lang={locale} dir={dirFor(locale)} data-theme={theme}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href={FONTS_URL} />
      </head>
      <body className="font-sans min-h-screen antialiased">
        {children}
        <ToastHost />
        <SwRegister />
      </body>
    </html>
  );
}
