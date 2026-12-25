import { StaffPortalLogin } from "@/components/auth/staff-portal-login";

export default function BillingLoginPage() {
  return (
    <StaffPortalLogin
      expectedRole="billing"
      portalTitle="Billing Portal"
      subtitle="Sign in to manage running room charges, pharmacy charges, insurance claims, settlements, and receipts."
    />
  );
}
