import { notFound } from "next/navigation";

// Unknown address inside a language: our «Не найдено» ([lang]/not-found.tsx) with the public header,
// not the bare built-in Next page. Every existing route is more specific and still wins.
export default function MissingPage() {
  notFound();
}
