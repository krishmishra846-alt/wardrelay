import { Suspense } from "react";
import { PortalShell } from "@/components/hms/portal-shell";

export default function WardCoordinatorLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F4F7F6]" />}>
      <PortalShell expectedRole="ward_coordinator">{children}</PortalShell>
    </Suspense>
  );
}
