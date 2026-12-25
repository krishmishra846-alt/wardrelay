import { StaffPortalLogin } from "@/components/auth/staff-portal-login";

export default function NurseLoginPage() {
  return (
    <StaffPortalLogin
      expectedRole="nurse"
      portalTitle="Nurse Portal"
      subtitle="Sign in to access your assigned ward care board, vitals entry, nursing notes, care plans, and MAR."
    />
  );
}
