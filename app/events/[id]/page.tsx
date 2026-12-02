import { notFound, permanentRedirect } from "next/navigation";
import { definePublic } from "@/access/define";
import { getPortalEvent } from "@/data/events";
import { eventPath } from "@/domain/events";

// PUB-12: an event's address without its name goes to the full one.
export default definePublic(async function EventById({ caller, params }) {
  const { id } = (await params) as { id: string };
  const event = await getPortalEvent({ caller }, id);
  if (!event) notFound();
  permanentRedirect(eventPath(event));
});
