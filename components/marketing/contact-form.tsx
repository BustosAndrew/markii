"use client";

import { useState } from "react";
import { ArrowRight, CircleCheck } from "lucide-react";
import { sendContactMessage } from "@/lib/api/contact";
import { ApiClientError } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, Select, Textarea } from "@/components/ui/field";

export function ContactForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [topic, setTopic] = useState("general");
  const [message, setMessage] = useState("");
  const [company, setCompany] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || message.trim().length < 10) {
      setError("Enter your name and a message of at least 10 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await sendContactMessage({
        name,
        email,
        topic: topic as "general" | "sales" | "support" | "billing",
        message,
        company,
      });
      setSent(true);
      setName("");
      setEmail("");
      setTopic("general");
      setMessage("");
      setCompany("");
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Something went wrong. Try again, or email support@markii.shop.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div role="status" className="rounded-[var(--radius-card)] border border-border bg-surface p-8 shadow-md">
        <CircleCheck className="mb-4 text-brand" size={32} />
        <p className="text-lg font-semibold tracking-tight text-foreground">
          Message sent
        </p>
        <p className="mt-2 text-sm leading-6 text-muted">
          Thanks. We will get back to you at the email you left. For something
          urgent, you can also write{" "}
          <a
            href="mailto:support@markii.shop"
            className="text-foreground underline-offset-2 hover:underline"
          >
            support@markii.shop
          </a>
          .
        </p>
        <Button
          type="button"
          variant="secondary"
          className="mt-6"
          onClick={() => setSent(false)}
        >
          Send another
        </Button>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => void onSubmit(e)}
      className="relative min-w-0 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-md sm:p-8"
      aria-labelledby="contact-heading"
    >
      <h2 id="contact-heading" className="mb-6 text-xl font-semibold tracking-tight">Send a message</h2>
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Label htmlFor="contact-name">Name</Label>
          <Input
            id="contact-name"
            name="name"
            autoComplete="name"
            maxLength={120}
            className="text-base sm:text-sm"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
          />
        </div>
        <div>
          <Label htmlFor="contact-email">Email</Label>
          <Input
            id="contact-email"
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
            className="text-base sm:text-sm"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
          />
        </div>
      </div>

      <div className="mt-5">
        <Label htmlFor="contact-topic">Topic</Label>
        <Select
          id="contact-topic"
          name="topic"
          className="text-base sm:text-sm"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          disabled={busy}
        >
          <option value="general">General</option>
          <option value="sales">Sales</option>
          <option value="support">Support</option>
          <option value="billing">Billing</option>
        </Select>
      </div>

      <div className="mt-5">
        <Label htmlFor="contact-message">Message</Label>
        <Textarea
          id="contact-message"
          name="message"
          required
          minLength={10}
          maxLength={5000}
          aria-describedby="message-help"
          className="text-base placeholder:text-foreground/60 sm:text-sm"
          rows={6}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          disabled={busy}
          placeholder="What can we help with?"
        />
        <p id="message-help" className="mt-2 text-xs leading-5 text-foreground/70">
          At least 10 characters. Please leave out passwords and payment details.
        </p>
      </div>

      {/* Honeypot — hidden from people, not from naive bots */}
      <div
        aria-hidden
        className="pointer-events-none absolute -left-[9999px] h-0 w-0 overflow-hidden opacity-0"
      >
        <Label htmlFor="contact-company">Company</Label>
        <Input
          id="contact-company"
          name="company"
          tabIndex={-1}
          autoComplete="off"
          value={company}
          onChange={(e) => setCompany(e.target.value)}
        />
      </div>

      <div role="alert"><FieldError>{error}</FieldError></div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button type="submit" className="w-full py-3 sm:w-auto" disabled={busy}>
          {busy ? "Sending…" : "Send message"}
          {!busy && <ArrowRight size={16} />}
        </Button>
      </div>
    </form>
  );
}
