import { Check, FileImage, Lock, Mail, Plus } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";
import { StoreTypePhoto } from "./store-type-photo";

// Pictures of the dashboard and of what a buyer or member sees, for the two digital
// store types. Wording follows the real screens and emails. Nothing here is a control:
// buttons are drawn as text so nobody tabs to one that does nothing.

const money = (minor: number) => formatMinor(minor, "USD");
const drawnButton = "w-fit rounded-[var(--radius-control)] border border-border px-3 py-2 text-xs font-medium";

export const examplePrint = {
  store: "Harbor Prints",
  name: "Boathouse at dawn",
  file: "boathouse-at-dawn.jpg",
  priceMinor: 1200,
  downloads: 5,
  days: 30,
};

export const exampleClub = { store: "Weeknight Kitchen", name: "Kitchen Club", monthlyMinor: 1200, yearlyMinor: 12000 };

function Rows({ rows }: { rows: [label: string, value: string][] }) {
  return (
    <dl className="divide-y divide-border">
      {rows.map(([label, value]) => (
        <div key={label} className="flex gap-4 py-3">
          <dt className="w-28 shrink-0 text-foreground/75">{label}</dt>
          <dd className="min-w-0 font-medium break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function FileProductVisual() {
  const { name, file, priceMinor } = examplePrint;
  return (
    <figure className="rounded-[var(--radius-card)] bg-tint-green p-[7%] text-sm">
      <div className="overflow-hidden rounded-xl bg-surface shadow-md">
        <StoreTypePhoto type="downloads" className="aspect-[2/1] w-full" />
        <div className="px-5 pt-4 pb-5">
          <figcaption className="text-foreground/75">Example product</figcaption>
          <p className="mt-1 flex flex-wrap justify-between gap-2 text-base font-semibold">{name} <span>{money(priceMinor)}</span></p>
          <p className="mt-4 flex items-center gap-3 rounded-[var(--radius-control)] border border-border p-3">
            <FileImage size={20} aria-hidden="true" className="shrink-0" />
            <span className="min-w-0 flex-1 font-medium break-words">{file}</span>
            <span className="flex shrink-0 items-center gap-1 text-foreground/75"><Lock size={14} aria-hidden="true" /> Private</span>
          </p>
        </div>
      </div>
    </figure>
  );
}

export function DownloadRulesVisual() {
  const { name, downloads, days } = examplePrint;
  return (
    <figure className="rounded-[var(--radius-card)] border border-border bg-surface p-[6%] text-sm shadow-md">
      <figcaption className="border-b border-border pb-4">
        <span className="block text-lg font-semibold tracking-tight">Example download rules</span>
        <span className="mt-1 block text-foreground/75">{name}</span>
      </figcaption>
      <Rows rows={[["Download limit", `${downloads} downloads`], ["Expiry", `${days} days after purchase`]]} />
      <p className="border-t border-border pt-4 text-foreground/75">Leave both unset for unlimited downloads that never expire.</p>
    </figure>
  );
}

export function DownloadEmailVisual() {
  const { store, name, downloads } = examplePrint;
  return (
    <figure className="rounded-[var(--radius-card)] bg-tint-blue p-[7%] text-sm">
      <figcaption className="mb-4 flex items-center gap-2 font-medium"><Mail size={18} aria-hidden="true" /> Example email from {store}</figcaption>
      <div className="rounded-xl bg-surface p-5 shadow-md">
        <p className="text-lg font-semibold tracking-tight">Your download is ready</p>
        <p className="mt-2 leading-6 text-foreground/75">Your download from order #1042 is ready.</p>
        <div className="mt-4 rounded-[var(--radius-control)] border border-border p-4">
          <p className="font-semibold">{name}</p>
          <p className="mt-1 text-foreground/75">{downloads} downloads · available until April 2</p>
          <p className="mt-4 w-fit rounded-[var(--radius-control)] bg-foreground px-4 py-2.5 font-medium text-background">Download</p>
        </div>
      </div>
    </figure>
  );
}

export function DownloadHelpVisual() {
  const { name, downloads } = examplePrint;
  return (
    <figure className="rounded-[var(--radius-card)] border border-border bg-surface p-[6%] text-sm shadow-md">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <span className="text-lg font-semibold tracking-tight">Example order #1042</span>
        <span className="text-foreground/75">Paid {money(examplePrint.priceMinor)}</span>
      </figcaption>
      <p className="mt-4 font-medium">{name}</p>
      <p className="mt-1 text-foreground/75">{downloads} of {downloads} downloads used</p>
      <div aria-hidden="true" className="mt-4 flex flex-wrap gap-2">
        <p className={drawnButton}>Reissue download</p>
        <p className={drawnButton}>Revoke access</p>
      </div>
      <p className="mt-5 flex items-center gap-2 border-t border-border pt-4 text-success-strong"><Check size={16} aria-hidden="true" /> Reissued. The count starts again at zero.</p>
    </figure>
  );
}

export function MembershipPlansVisual() {
  const { name, monthlyMinor, yearlyMinor } = exampleClub;
  return (
    <figure className="rounded-[var(--radius-card)] bg-tint-blue p-[7%] text-sm">
      <figcaption className="mb-4 font-medium">Example membership · {exampleClub.store}</figcaption>
      <div className="rounded-xl bg-surface p-5 shadow-md">
        <p className="text-lg font-semibold tracking-tight">{name}</p>
        <dl className="mt-3 divide-y divide-border border-t border-border">
          {[
            ["Monthly", "Renews each month", money(monthlyMinor)],
            ["Yearly", "Renews each year", money(yearlyMinor)],
          ].map(([title, detail, price]) => (
            <div key={title} className="flex items-center justify-between gap-4 pt-3 not-last:pb-3">
              <dt className="font-medium">{title}<span className="block font-normal text-foreground/75">{detail}</span></dt>
              <dd className="text-base font-semibold tabular-nums">{price}</dd>
            </div>
          ))}
        </dl>
      </div>
    </figure>
  );
}

export function MemberAccountVisual() {
  const { store, name } = exampleClub;
  return (
    <figure className="rounded-[var(--radius-card)] bg-tint-sand p-[7%] text-sm">
      <figcaption className="mb-4 font-medium">Example member account · {store}</figcaption>
      <div className="rounded-xl bg-surface p-5 shadow-md">
        <p className="text-lg font-semibold tracking-tight">{name}</p>
        <Rows rows={[["Access", "Active, through May 3"], ["Billing", "Renews automatically"]]} />
        <p aria-hidden="true" className={`mt-2 ${drawnButton}`}>Cancel renewal (keep access until May 3)</p>
      </div>
    </figure>
  );
}

export function RenewalVisual() {
  const price = money(exampleClub.monthlyMinor);
  return (
    <Timeline
      caption="Example monthly membership"
      events={[
        ["March 3", "Joined", `Paid ${price}`],
        ["April 3", "Renewed", `Stripe charged ${price}`],
        ["April 20", "Member canceled the renewal", "Access stays on"],
        ["May 3", "Access ends", "No further charge"],
      ]}
    />
  );
}

export function MemberListVisual() {
  return (
    <figure className="rounded-[var(--radius-card)] bg-tint-green p-[7%] text-sm">
      <figcaption className="mb-4 font-medium text-on-tint-green">Example members · {exampleClub.name}</figcaption>
      <ul className="divide-y divide-border rounded-xl bg-surface px-5 shadow-md">
        {[
          ["Priya N.", "Renews yearly", "Active"],
          ["Tom W.", "Added by you, no expiry", "Active"],
          ["Lena K.", "Removed by you", "Revoked"],
        ].map(([name, detail, status]) => (
          <li key={name} className="flex items-center gap-3 py-3">
            <span className="min-w-0 flex-1"><span className="block font-medium">{name}</span><span className="block text-foreground/75">{detail}</span></span>
            <span className={status === "Active" ? "rounded-full bg-success-bg px-2.5 py-1 text-xs font-medium text-success-strong" : "rounded-full bg-hover px-2.5 py-1 text-xs font-medium text-foreground/75"}>{status}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** What an import brings, beside what the merchant has to add again. */
export function MovingListVisual({ caption, comes, again }: { caption: string; comes: string[]; again: string[] }) {
  return (
    <figure className="rounded-[var(--radius-card)] bg-tint-green p-[7%] text-sm">
      <figcaption className="mb-4 font-medium text-on-tint-green">{caption}</figcaption>
      <div className="grid gap-x-6 gap-y-5 rounded-xl bg-surface p-5 shadow-md min-[420px]:grid-cols-2">
        <div>
          <p className="font-semibold">Comes over</p>
          <ul className="mt-2 space-y-2">
            {comes.map((item) => (
              <li key={item} className="flex gap-2"><Check size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-success-strong" /> {item}</li>
            ))}
          </ul>
        </div>
        <div>
          <p className="font-semibold">You add again</p>
          <ul className="mt-2 space-y-2">
            {again.map((item) => (
              <li key={item} className="flex gap-2"><Plus size={16} aria-hidden="true" className="mt-0.5 shrink-0" /> {item}</li>
            ))}
          </ul>
        </div>
      </div>
    </figure>
  );
}

export function PastBuyersNoteVisual() {
  return (
    <figure className="rounded-[var(--radius-card)] bg-tint-blue p-[7%] text-sm">
      <figcaption className="mb-4 flex items-center gap-2 font-medium"><Mail size={18} aria-hidden="true" /> Example note you send to past buyers</figcaption>
      <div className="space-y-3 rounded-xl bg-surface p-5 leading-6 shadow-md">
        <p className="text-lg font-semibold tracking-tight">Please save your prints by June 30</p>
        <p className="text-foreground/75">{examplePrint.store} is moving to a new store. The download links you already have will stop working when the old one closes, so save your files before then.</p>
        <p className="text-foreground/75">Thank you for hanging our photos on your walls.</p>
      </div>
    </figure>
  );
}

export function PaidThroughVisual() {
  return (
    <figure className="rounded-[var(--radius-card)] border border-border bg-surface p-[6%] text-sm shadow-md">
      <figcaption className="border-b border-border pb-4 text-lg font-semibold tracking-tight">Example list from the old platform</figcaption>
      <Rows rows={[["Priya N.", "Monthly, paid through June 14"], ["Tom W.", "Monthly, paid through June 27"], ["Lena K.", "Yearly, paid through September 2"]]} />
    </figure>
  );
}

function Timeline({ caption, events }: { caption: string; events: [date: string, title: string, detail: string][] }) {
  return (
    <figure className="rounded-[var(--radius-card)] border border-border bg-surface p-[6%] text-sm shadow-md">
      <figcaption className="border-b border-border pb-4 text-lg font-semibold tracking-tight">{caption}</figcaption>
      <ol className="mt-5">
        {events.map(([date, title, detail]) => (
          <li key={date} className="relative flex gap-4 pb-5 pl-6 before:absolute before:top-1.5 before:left-0 before:size-2.5 before:rounded-full before:bg-foreground last:pb-0 not-last:after:absolute not-last:after:top-5 not-last:after:bottom-0 not-last:after:left-1 not-last:after:border-l not-last:after:border-border">
            <span className="w-16 shrink-0 text-foreground/75">{date}</span>
            <span><span className="block font-medium">{title}</span><span className="mt-0.5 block text-foreground/75">{detail}</span></span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

export function MemberMoveVisual() {
  return (
    <Timeline
      caption="Example: moving Priya"
      events={[
        ["June 3", "Creates an account", "On your new store"],
        ["June 4", "You add 10 days", "The time already paid for"],
        ["June 5", "Old subscription canceled", "You do this on the old platform"],
        ["June 14", "Joins again", `Pays ${money(exampleClub.monthlyMinor)} by card`],
      ]}
    />
  );
}
