import { notFound, permanentRedirect } from "next/navigation";
import { definePublic } from "@/access/define";
import { getPortalProgramme } from "@/data/programmes-portal";

// PUB-12: a programme's address without its name goes to the full one.
export default definePublic(async function ProgrammeById({ caller, params }) {
  const { id } = (await params) as { id: string };
  const programme = await getPortalProgramme({ caller }, id);
  if (!programme) notFound();
  permanentRedirect(programme.path);
});
