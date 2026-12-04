import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nexo · CRM conversacional",
  description: "Un solo inbox para todas tus conversaciones. Propio, privado y con IA supervisada.",
  icons: {
    icon:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230866FF'/%3E%3Cpath d='M9 23V9h3.4l7.2 9.1V9H23v14h-3.4L12.4 13.9V23H9z' fill='white'/%3E%3C/svg%3E",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&family=Sora:wght@500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
