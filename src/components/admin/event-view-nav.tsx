import Link from "next/link";

export function EventViewNav({ archived }: { archived: boolean }) {
  return (
    <nav aria-label="Event views" className="flex gap-1 border-b border-border-soft">
      {[
        { label: "Events", href: "/admin/events", active: !archived },
        { label: "Archived", href: "/admin/events?view=archived", active: archived },
      ].map(({ label, href, active }) => (
        <Link
          key={label}
          href={href}
          aria-current={active ? "page" : undefined}
          className={`border-b-2 px-4 py-3 text-sm font-semibold transition-colors ${
            active
              ? "border-brand text-brand"
              : "border-transparent text-ink-muted hover:border-border-soft hover:text-ink"
          }`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
