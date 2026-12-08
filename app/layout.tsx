import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./collaboration.css";
import "./sales.css";
import "./portfolio.css";
import "./receivables.css";
import "./finance.css";
import "./fiscal.css";
import "./fiscal-billing.css";
import "./fiscal-taxes.css";
import "./colors.css";
import "./catalog-editorial.css";
import "./catalog-controls.css";
import "./erp-shell.css";
import "./dashboard.css";

export const metadata: Metadata = {
  title: "ERP PLN | Gestão têxtil",
  description: "Organize o acervo PLN, prepare catálogos e acompanhe propostas, pedidos, notas fiscais, contas a pagar e contas a receber.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export const viewport: Viewport = {
  themeColor: "#f6f7f9",
  colorScheme: "light",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <head>
        <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
        <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
