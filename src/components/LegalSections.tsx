/** Разделы юридических страниц из словаря: заголовок + абзацы или список. Стоят внутри .prose-wc. */
export type LegalSection = { h: string; p: readonly string[] } | { h: string; ul: readonly string[] };

export function LegalSections({ sections }: { sections: readonly LegalSection[] }) {
  return (
    <>
      {sections.map((sec) => (
        <section key={sec.h}>
          <h2>{sec.h}</h2>
          {"ul" in sec ? (
            <ul>
              {sec.ul.map((li) => (
                <li key={li}>{li}</li>
              ))}
            </ul>
          ) : (
            sec.p.map((p) => <p key={p}>{p}</p>)
          )}
        </section>
      ))}
    </>
  );
}

export function Contact({ email, withText, noneText }: { email: string; withText: string; noneText: string }) {
  return (
    <p>
      {email ? (
        <>
          {withText} <a href={`mailto:${email}`}>{email}</a>.
        </>
      ) : (
        noneText
      )}
    </p>
  );
}
