import { PharmacyView } from "@/components/hms/pharmacy-views";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return <PharmacyView section="prescription" prescriptionId={id} />; }
