import { getTranslations } from "next-intl/server";
import { deleteListingPhoto, uploadListingPhoto } from "@/actions/listing-photos";
import { listingPhotoInfo, type Listing } from "@/data/listing-photos";
import { Field, Form, Hidden } from "./form";
import { Section } from "./page";

const src = (listing: Listing, version: number, small = false) =>
  `/media/${"eventId" in listing ? "events" : "programmes"}/${"eventId" in listing ? listing.eventId : listing.programmeId}?${small ? "w=960&" : ""}v=${version}`;

/** EVT-5, PRG-8: the photo across the top of a public page, sized for phones and wide screens. */
export async function ListingPhoto({ listing }: { listing: Listing }) {
  const photo = await listingPhotoInfo({}, listing);
  if (!photo) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- re-encoded uploads, served at two widths
    <img
      src={src(listing, photo.version)}
      srcSet={`${src(listing, photo.version, true)} 960w, ${src(listing, photo.version)} 1920w`}
      sizes="(min-width: 1024px) 1024px, 100vw"
      alt={photo.alt}
      className="aspect-[2/1] max-h-[22rem] w-full rounded-xl border border-line object-cover sm:aspect-[3/1]"
    />
  );
}

/** For metadata: the photo's address, to share as the page's preview image. */
export async function listingPhotoUrl(listing: Listing): Promise<string | undefined> {
  const photo = await listingPhotoInfo({}, listing);
  return photo ? src(listing, photo.version) : undefined;
}

/** EVT-5, PRG-8: on the team's page, add, replace or remove the photo. */
export async function ListingPhotoEditor({ listing }: { listing: Listing }) {
  const t = await getTranslations("ListingPhoto");
  const c = await getTranslations("Common");
  const photo = await listingPhotoInfo({}, listing);
  const hidden = "eventId" in listing ? <Hidden name="eventId" value={listing.eventId} /> : <Hidden name="programmeId" value={listing.programmeId} />;
  return (
    <Section title={t("title")} id="photo">
      <p className="text-muted">{t("lead")}</p>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- the current photo
        <img src={src(listing, photo.version, true)} alt={photo.alt} className="aspect-[2/1] w-full rounded-md border border-line object-cover" />
      ) : null}
      <Form action={uploadListingPhoto} submit={photo ? t("replace") : t("upload")} pendingLabel={c("working")}>
        {hidden}
        <Field name="photo" type="file" label={t("photo")} hint={t("photoHint")} />
        <Field name="alt" label={t("alt")} hint={t("altHint")} defaultValue={photo?.alt ?? ""} />
      </Form>
      {/* Always rendered, so its notice survives the refresh that follows (see AGENTS.md). */}
      <Form action={deleteListingPhoto} submit={t("remove")} pendingLabel={c("working")} danger subtle hideSubmit={!photo}>
        {hidden}
      </Form>
    </Section>
  );
}
