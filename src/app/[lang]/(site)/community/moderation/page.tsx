import type { Metadata } from "next";
import { ModerationQueue } from "@/components/ModerationQueue";
import { communityDict } from "@/lib/community/i18n";
import { langFrom } from "@/lib/i18n/params";

export const metadata: Metadata = { robots: { index: false } };

export default async function ModerationPage(props: PageProps<"/[lang]/community/moderation">) {
  const lang = await langFrom(props.params);
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-7">
      <h1 className="mb-8 text-3xl font-semibold tracking-tight">{communityDict(lang).mine.moderation}</h1>
      {url && key ? <ModerationQueue url={url} publicKey={key} lang={lang} /> : null}
    </main>
  );
}
