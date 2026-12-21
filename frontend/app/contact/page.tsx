"use client";

import React, { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Mail, Send } from "lucide-react";
import { PublicShell } from "@/components/public/public-shell";
import { API_BASE } from "@/lib/api/client";

export default function ContactPage() {
  const [name, setName] = useState("");
  const [organization, setOrganization] = useState("");
  const [email, setEmail] = useState("");
  const [roleOrTeam, setRoleOrTeam] = useState("");
  const [message, setMessage] = useState("");
  const [websiteHoneypot, setWebsiteHoneypot] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [referenceId, setReferenceId] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (name.trim().length < 2 || organization.trim().length < 2 || message.trim().length < 10) {
      setError("Please fill in your name, organization, and a message of at least 10 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE}/api/v1/public/contact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          organization: organization.trim(),
          email: email.trim(),
          role_or_team: roleOrTeam.trim() || null,
          message: message.trim(),
          website_honeypot: websiteHoneypot,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || "Unable to submit your inquiry right now.");
      }
      setReferenceId(data.reference_id || "RECEIVED");
      setName("");
      setOrganization("");
      setEmail("");
      setRoleOrTeam("");
      setMessage("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit contact form.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PublicShell>
      <section className="border-b border-[#E3ECE9] bg-white">
        <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 lg:px-8">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E7F4F0] px-3 py-1 text-xs font-medium text-[#105F5B]">
            <Mail className="h-3.5 w-3.5" />
            Contact &amp; Pilot Inquiries
          </span>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight text-[#192F36] sm:text-4xl">
            Get in touch with the WardRelay team
          </h1>
          <p className="mt-3 text-base text-[#718389]">
            Questions about hospital workflows, architecture, or pilot evaluations? Submit an
            inquiry below. For immediate hands-on exploration, launch the{" "}
            <Link href="/judge-demo" className="font-medium text-[#147D78] underline underline-offset-4">
              Interactive Judge Demo
            </Link>
            .
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-[#E3ECE9] bg-white p-6 shadow-xs sm:p-8">
          {referenceId ? (
            <div className="rounded-xl border border-[#CBE4DC] bg-[#E7F4F0] p-6">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-[#105F5B]" />
                <div>
                  <h2 className="text-base font-semibold text-[#192F36]">
                    Inquiry recorded
                  </h2>
                  <p className="mt-1 text-sm text-[#192F36]/80">
                    Your message has been validated and stored by the backend under reference{" "}
                    <span className="font-mono font-semibold">{referenceId}</span>.
                  </p>
                  <button
                    type="button"
                    onClick={() => setReferenceId(null)}
                    className="mt-4 inline-flex min-h-[44px] items-center rounded-xl bg-white px-4 py-2 text-sm font-medium text-[#105F5B] shadow-xs hover:bg-[#F0F8F5]"
                  >
                    Submit another inquiry
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  {error}
                </div>
              )}

              {/* Honeypot field hidden from users */}
              <div className="hidden" aria-hidden="true">
                <label htmlFor="website_honeypot">Website</label>
                <input
                  id="website_honeypot"
                  name="website_honeypot"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={websiteHoneypot}
                  onChange={(e) => setWebsiteHoneypot(e.target.value)}
                />
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label htmlFor="contact-name" className="block text-sm font-medium text-[#192F36]">
                    Full name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="contact-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Dr. Ananya Verma"
                    className="mt-1.5 w-full rounded-xl border border-[#E3ECE9] bg-white px-3.5 py-2.5 text-sm text-[#192F36] focus:border-[#147D78] focus:outline-none focus:ring-2 focus:ring-[#147D78]/20"
                  />
                </div>

                <div>
                  <label htmlFor="contact-org" className="block text-sm font-medium text-[#192F36]">
                    Hospital / Organization <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="contact-org"
                    type="text"
                    required
                    minLength={2}
                    maxLength={160}
                    value={organization}
                    onChange={(e) => setOrganization(e.target.value)}
                    placeholder="City General Hospital"
                    className="mt-1.5 w-full rounded-xl border border-[#E3ECE9] bg-white px-3.5 py-2.5 text-sm text-[#192F36] focus:border-[#147D78] focus:outline-none focus:ring-2 focus:ring-[#147D78]/20"
                  />
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label htmlFor="contact-email" className="block text-sm font-medium text-[#192F36]">
                    Work email <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="contact-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@hospital.org"
                    className="mt-1.5 w-full rounded-xl border border-[#E3ECE9] bg-white px-3.5 py-2.5 text-sm text-[#192F36] focus:border-[#147D78] focus:outline-none focus:ring-2 focus:ring-[#147D78]/20"
                  />
                </div>

                <div>
                  <label htmlFor="contact-role" className="block text-sm font-medium text-[#192F36]">
                    Role or department
                  </label>
                  <input
                    id="contact-role"
                    type="text"
                    maxLength={100}
                    value={roleOrTeam}
                    onChange={(e) => setRoleOrTeam(e.target.value)}
                    placeholder="Medical Operations / Ward Coordination"
                    className="mt-1.5 w-full rounded-xl border border-[#E3ECE9] bg-white px-3.5 py-2.5 text-sm text-[#192F36] focus:border-[#147D78] focus:outline-none focus:ring-2 focus:ring-[#147D78]/20"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="contact-message" className="block text-sm font-medium text-[#192F36]">
                  Message <span className="text-red-600">*</span>
                </label>
                <textarea
                  id="contact-message"
                  required
                  minLength={10}
                  maxLength={2000}
                  rows={5}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Share your discharge workflow questions or evaluation goals (do not include real patient information)."
                  className="mt-1.5 w-full rounded-xl border border-[#E3ECE9] bg-white px-3.5 py-2.5 text-sm text-[#192F36] focus:border-[#147D78] focus:outline-none focus:ring-2 focus:ring-[#147D78]/20"
                />
                <p className="mt-1.5 text-xs text-[#718389]">
                  Please do not submit real patient records or protected health information.
                </p>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#147D78] px-6 py-2.5 text-sm font-medium text-white shadow-xs transition-colors hover:bg-[#105F5B] disabled:opacity-60"
              >
                <Send className="h-4 w-4" />
                <span>{submitting ? "Submitting..." : "Send Inquiry"}</span>
              </button>
            </form>
          )}
        </div>
      </section>
    </PublicShell>
  );
}
