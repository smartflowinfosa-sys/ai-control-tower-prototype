import type { Metadata } from "next";
import { Tajawal, Inter } from "next/font/google";
import "./globals.css";
import "./glass-theme.css";
import Sidebar from "@/components/layout/Sidebar";
import GlobalFloatingWidgets from "@/components/common/GlobalFloatingWidgets";
import { NotificationProvider } from "@/components/common/NotificationContext";
import { LanguageProvider } from "@/components/common/LanguageContext";
import AuthProvider from "@/components/common/AuthProvider";
import { SectionPermissionsProvider } from "@/components/common/SectionPermissionsContext";
import { Suspense } from "react";

const tajawal = Tajawal({
  variable: "--font-tajawal",
  subsets: ["arabic"],
  weight: ["400", "500", "700", "800"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

export const metadata: Metadata = {
  title: "Zahi Control System | برج مراقبة زاهي",
  description: "نظام إدارة العمليات وسلاسل الإمداد الذكية لمطاعم زاهي",
  manifest: "/manifest.json",
  icons: {
    icon: "/zahi-logo.png?v=2",
    apple: "/zahi-logo.png?v=2",
  },
  openGraph: {
    title: "Zahi Control System | برج مراقبة زاهي",
    description: "نظام إدارة العمليات وسلاسل الإمداد الذكية لمطاعم زاهي",
    images: [
      {
        url: "/zahi-logo.png?v=2",
        width: 1200,
        height: 630,
        alt: "Zahi Control System",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Zahi Control System | برج مراقبة زاهي",
    description: "نظام إدارة العمليات وسلاسل الإمداد الذكية لمطاعم زاهي",
    images: ["/zahi-logo.png?v=2"],
  },
  appleWebApp: {
    capable: true,
    title: "زاهي",
    statusBarStyle: "black-translucent",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ar"
      dir="rtl"
      suppressHydrationWarning
      className={`${tajawal.variable} ${inter.variable} antialiased h-full bg-[#06090e]`}
      style={{ backgroundColor: "#06090e", colorScheme: "dark" }}
    >
      <body
        suppressHydrationWarning
        className="min-h-screen flex bg-[#06090e] bg-[url('/bg-dashboard.jpg')] bg-cover bg-center bg-fixed bg-no-repeat text-white relative"
        style={{ backgroundColor: "#06090e" }}
      >
        {/* Subtle dark overlay to ensure white text and crystal glassmorphism remain perfectly sharp */}
        <div className="fixed inset-0 bg-black/20 pointer-events-none -z-10" aria-hidden="true" />
        <AuthProvider>
          <LanguageProvider>
            <NotificationProvider>
              <Suspense fallback={null}>
                <SectionPermissionsProvider>
                  <Suspense fallback={<aside className="w-20 hidden md:flex" />}>
                    <Sidebar />
                  </Suspense>
                  <main className="flex-1 min-w-0 p-6 md:p-8 lg:p-10 overflow-y-auto">
                    {children}
                  </main>
                  <Suspense fallback={null}>
                    <GlobalFloatingWidgets />
                  </Suspense>
                </SectionPermissionsProvider>
              </Suspense>
            </NotificationProvider>
          </LanguageProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
