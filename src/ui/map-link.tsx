import { getTranslations } from "next-intl/server";
import { mapUrl, type MapService } from "@/domain/links";

const NAMES: Record<MapService, string> = { openstreetmap: "OpenStreetMap", google: "Google Maps", apple: "Apple Maps" };

/** PUB-18: the location on the chosen map service, as a plain link. */
export async function MapLink({ location, service }: { location: string; service: MapService }) {
  const t = await getTranslations("Portal");
  return (
    <a href={mapUrl(service, location)} target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline underline-offset-2">
      {t("openMap", { service: NAMES[service] })}
      <span className="sr-only"> {t("newTab")}</span>
    </a>
  );
}
