import type { Prisma } from "@prisma/client";
import type { EventRowData } from "@/components/admin/event-row";

type EventWithRsvps = Prisma.EventGetPayload<{
  include: { rsvps: { include: { attendance: true } } };
}>;

function toDisplayStatus(event: { startTime: Date; endTime: Date; isPublished: boolean }) {
  if (!event.isPublished) {
    return { label: "Draft", bg: "#f3f4f6", color: "#4b5563" };
  }
  const now = new Date();
  if (now < new Date(event.startTime)) return { label: "Upcoming", bg: "#e1e8ff", color: "#1f3aa3" };
  if (now > new Date(event.endTime)) return { label: "Past", bg: "#efece3", color: "#8a8a93" };
  return { label: "Live", bg: "#d2ecd9", color: "#2c5d3e" };
}

export function mapEventToRow(event: EventWithRsvps): EventRowData {
  const now = new Date();
  const isPast = new Date(event.endTime) < now;

  const activeRsvps = event.rsvps.filter(
    (rsvp) => rsvp.status !== "CANCELED"
  );

  const checkedInCountForEvent = activeRsvps.filter((rsvp) => Boolean(rsvp.attendance)).length;
  const capacity = event.capacity ?? 0;
  const progress = capacity > 0 ? Math.round((checkedInCountForEvent / capacity) * 100) : 0;
  const baseStatus = event.isArchived
    ? { label: "Archived", bg: "#efece3", color: "#6b6873" }
    : toDisplayStatus(event);

  // Deterministic date formatting for Server Components
  const formattedDate = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(event.startTime));

  return {
    id: event.id,
    imageUrl: event.imageUrl,
    title: event.title,
    status: baseStatus,
    meta: `${formattedDate} · ${event.location}`,
    leftInfo: capacity > 0 ? `${checkedInCountForEvent} / ${capacity} checked in` : "No capacity set",
    rightInfo: `${activeRsvps.length} RSVPs`,
    progress,
    progressFill: isPast ? "#8a8a93" : "#2f5fe8",
    dim: isPast && !event.isArchived,
    actions: event.isArchived ? [] : [
      { label: "QR", variant: "primary", href: `/admin/events/${event.id}/check-in` },
      { label: "Scan", variant: "primary", href: `/admin/events/${event.id}/scan` },
      { label: "RSVPs", variant: "accent", href: `/admin/events/${event.id}/rsvps` },
      { label: "Edit", variant: "ghost", href: `/admin/events/${event.id}/edit` },
    ],
  };
}

