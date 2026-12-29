import { Suspense } from "react";
import { connection } from "next/server";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { isAdminRole, getFirstAllowedHref } from "@/lib/permissions";
import TechrarOperationalClient from "@/components/techrar/TechrarOperationalClient";

async function TechrarOperationalContent() {
  await connection();
  const session = await getServerSession(authOptions);

  if (!session) {
    redirect("/login");
  }

  const sessionUser = session.user as {
    role?: string;
    permissions?: string[] | null;
    allowed_sections?: string[] | null;
  } | undefined;

  const rawRole = sessionUser?.role || "";
  if (!isAdminRole(rawRole)) {
    redirect(getFirstAllowedHref(rawRole, sessionUser?.permissions, sessionUser?.allowed_sections));
  }

  return <TechrarOperationalClient />;
}

export default function TechrarOperationalPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-[60vh] items-center justify-center text-white font-bold">
          جاري تحميل الوضع الفعلي للاشتراكات...
        </div>
      }
    >
      <TechrarOperationalContent />
    </Suspense>
  );
}
