import { BillingView } from "@/components/hms/billing-views";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return <BillingView section="invoice" invoiceId={id} />; }
