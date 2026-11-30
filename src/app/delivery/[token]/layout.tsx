import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'بوابة توثيق وصول الشحنات | نظام زاهي',
  description: 'يرجى فتح الرابط والتقاط صورة البضاعة عند باب المستودع لتأكيد الوصول.',
  openGraph: {
    title: 'بوابة توثيق وصول الشحنات | نظام زاهي',
    description: 'يرجى فتح الرابط والتقاط صورة البضاعة عند باب المستودع لتأكيد الوصول.',
    type: 'website',
  },
};

export default function DeliveryTokenLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
