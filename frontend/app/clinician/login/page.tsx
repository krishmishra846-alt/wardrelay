import { StaffPortalLogin } from "@/components/auth/staff-portal-login";

export default function ClinicianLoginPage() {
  return (
    <StaffPortalLogin
      expectedRole="clinician"
      portalTitle="Clinician Portal"
      subtitle="Sign in to access your OPD queue, clinical charts, diagnoses, e-prescriptions, and discharge approvals."
    />
  );
}
