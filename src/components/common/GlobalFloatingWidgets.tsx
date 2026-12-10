"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";

const AIAssistantWidget = dynamic(
  () => import("@/components/chat/AIAssistantWidget"),
  { ssr: false }
);

const VoiceAIAgent = dynamic(
  () => import("@/components/voice/VoiceAIAgent"),
  { ssr: false }
);

const WelcomeToast = dynamic(
  () => import("@/components/common/WelcomeToast"),
  { ssr: false }
);

const GlobalMeetingBanner = dynamic(
  () => import("@/components/communications/GlobalMeetingBanner"),
  { ssr: false }
);

const UserPresenceHeartbeat = dynamic(
  () => import("@/components/common/UserPresenceHeartbeat"),
  { ssr: false }
);

export default function GlobalFloatingWidgets() {
  const pathname = usePathname();
  if (pathname === "/login" || pathname?.startsWith("/delivery")) {
    return null;
  }

  return (
    <>
      <UserPresenceHeartbeat />
      <GlobalMeetingBanner />
      <AIAssistantWidget />
      <VoiceAIAgent />
      <WelcomeToast />
    </>
  );
}

