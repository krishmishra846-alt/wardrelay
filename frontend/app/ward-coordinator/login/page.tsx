import { StaffPortalLogin } from "@/components/auth/staff-portal-login";

export default function WardCoordinatorLoginPage() {
  return (
    <StaffPortalLogin
      expectedRole="ward_coordinator"
      portalTitle="Ward Coordinator Portal"
      subtitle="Sign in to coordinate wards, admissions, bed allocations, staffing assignments, and discharge readiness."
    />
  );
}
