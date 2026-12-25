import { NurseView } from "@/components/hms/nurse-views";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return <NurseView section="patient" patientId={id} />; }
