import { Suspense } from "react";
import { AuthPortal } from "@/components/auth/auth-portal";

export default function SignupPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F4F7F6]" />}>
      <AuthPortal initialMode="signup" />
    </Suspense>
  );
}
