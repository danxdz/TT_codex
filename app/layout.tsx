import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Transport Tycoon MVP",
  description: "A small Transport Tycoon-style road and bus prototype.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
