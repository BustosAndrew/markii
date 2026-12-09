import { notFound } from "next/navigation";

/** Any path no other page answers — drawn by `../not-found.tsx`, in the page's language. */
export default function Unknown() {
  notFound();
}
