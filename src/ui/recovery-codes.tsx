import Link from "next/link";

/** Recovery codes, shown once (AUTH-7). */
export function RecoveryCodes({ codes, title, lead, done, href }: { codes: string[]; title: string; lead: string; done: string; href: string }) {
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p>{lead}</p>
      <ol aria-label={title} className="grid grid-cols-2 gap-2 rounded-md border border-line bg-surface p-4 font-mono" dir="ltr">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ol>
      <p>
        <Link href={href} className="inline-block rounded-md bg-accent px-4 py-2 font-medium text-accent-ink">
          {done}
        </Link>
      </p>
    </div>
  );
}
