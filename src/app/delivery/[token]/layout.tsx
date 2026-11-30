import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'بوابة توثيق وصول الشحنات | نظام زاهي',
  description: 'يرجى فتح الرابط والتقاط صورة البضاعة عند باب المستودع لتأكيد الوصول.',
  icons: {
    icon: '/zahi-logo.png?v=2',
    apple: '/zahi-logo.png?v=2',
  },
  openGraph: {
    title: 'بوابة توثيق وصول الشحنات | نظام زاهي',
    description: 'يرجى فتح الرابط والتقاط صورة البضاعة عند باب المستودع لتأكيد الوصول.',
    type: 'website',
    images: [
      {
        url: '/zahi-logo.png?v=2',
        width: 1200,
        height: 630,
        alt: 'Zahi Control System',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'بوابة توثيق وصول الشحنات | نظام زاهي',
    description: 'يرجى فتح الرابط والتقاط صورة البضاعة عند باب المستودع لتأكيد الوصول.',
    images: [
      {
        url: '/zahi-logo.png?v=2',
        width: 1200,
        height: 630,
        alt: 'Zahi Control System',
      },
    ],
  },
};

export default function DeliveryTokenLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
