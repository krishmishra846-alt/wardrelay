import { StaffPortalLogin } from "@/components/auth/staff-portal-login";

export default function PharmacyLoginPage() {
  return (
    <StaffPortalLogin
      expectedRole="pharmacy"
      portalTitle="Pharmacy Portal"
      subtitle="Sign in to manage e-prescription fulfillment, batch-level inventory, expiry warnings, and stock movements."
    />
  );
}
