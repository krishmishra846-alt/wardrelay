import { StaffPortalLogin } from "@/components/auth/staff-portal-login";

export default function AdminLoginPage() {
  return (
    <StaffPortalLogin
      expectedRole="administrator"
      portalTitle="Administrator Portal"
      subtitle="Sign in to manage your hospital workspace, staff invitations, departments, billing, and system-wide analytics."
    />
  );
}
