import { Suspense } from "react";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { RoleProvider } from "@/components/providers/role-provider";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "WardRelay AI — Discharge Readiness & Task Coordination",
  description:
    "Synthetic-data prototype turning discharge paperwork into a verified, role-based administrative workflow.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full bg-[#F4F7F6] text-[#192F36]">
        <Suspense fallback={<div className="min-h-screen bg-[#F4F7F6]" />}>
          <RoleProvider>{children}</RoleProvider>
        </Suspense>
      </body>
    </html>
  );
}
