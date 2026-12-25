"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api/client";
import { ManualInvitationComposer } from "@/components/invitations/manual-invitation-composer";
import { HmsError } from "@/components/hms/hms-ui";
import type { InvitationItem } from "@/types/wardrelay";

export default function ComposeInvitationPage() {
  const params = useParams<{ invitationId: string }>();
  const router = useRouter();
  const [inv, setInv] = useState<InvitationItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    if (!params?.invitationId) return;
    apiFetch<InvitationItem>(`/api/v1/invitations/${params.invitationId}`)
      .then((res) => {
        if (active) setInv(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load invitation.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [params?.invitationId]);

  if (loading) return <div className="p-8 text-sm text-[#718389]">Loading invitation composer...</div>;
  if (error || !inv) return <HmsError message={error || "Invitation not found."} />;

  return (
    <ManualInvitationComposer
      invitation={inv}
      onBack={() => router.push("/app/settings")}
      onUpdated={(next) => setInv(next)}
    />
  );
}
