import { Suspense } from "react";
import { AppShell } from "@/components/shell/app-shell";

export default function AppSectionLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F4F7F6]" />}>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
