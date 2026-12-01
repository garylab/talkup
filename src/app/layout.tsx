import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TalkUp",
  description: "Practice speaking with random topics, and manage your scripts.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "TalkUp",
  },
  icons: {
    icon: "/icons/icon.svg",
    apple: "/icons/icon.svg",
  },
};

export const viewport: Viewport = {
  themeColor: "#0a0a0b",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // `dark` is hardcoded: the app is dark-only (see globals.css). It lives on
  // <html> so koubo's `dark:` utilities resolve on the scripts/collections
  // pages, which were written for a toggleable theme.
  return (
    <html lang="en" className="dark">
      <head>
        <link rel="apple-touch-icon" href="/icons/icon.svg" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta
          name="apple-mobile-web-app-status-bar-style"
          content="black-translucent"
        />
        <meta name="mobile-web-app-capable" content="yes" />
      </head>
      {/* The service worker is registered by useServiceWorker() inside the
          authed shell, not by an inline script, so the update banner works. */}
      <body className="min-h-[100dvh] antialiased">{children}</body>
    </html>
  );
}
