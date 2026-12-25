import { ClinicianView } from "@/components/hms/clinician-views";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return <ClinicianView section="patient" patientId={id} />; }
