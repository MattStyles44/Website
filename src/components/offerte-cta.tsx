import {
  BerichtPictogram,
  PijlPictogram,
  TelefoonPictogram,
} from "@/components/pictogrammen";
import { LogoBol } from "@/components/logo-bol";
import { Knop, Sectie } from "@/components/ui";
import { offerteKnop } from "@/content/navigatie";
import { site } from "@/content/site";
import { telefoonKlik, whatsappLink } from "@/lib/klikken";
import { cn } from "@/lib/utils";

const linkKlassen =
  "inline-flex min-h-11 items-center gap-2 font-semibold underline decoration-2 underline-offset-4 hover:decoration-1";

/**
 * Vaste oproep aan het eind van elke pagina: offerte, WhatsApp of bellen.
 * Categorie en dienst gaan mee in de link, zodat het formulier (fase 6) ze kan invullen.
 * Met `metBol` staat de draaiende logo-bol klein naast de oproep (homepage).
 */
export function OfferteCta({
  categorie,
  dienst,
  metBol = false,
  titel = "Vrijblijvende offerte op maat",
}: {
  categorie?: string;
  dienst?: string;
  metBol?: boolean;
  /** Kop van de oproep; op een projectpagina een vraag die bij de dienst past. */
  titel?: string;
}) {
  const query = new URLSearchParams();
  if (categorie) query.set("categorie", categorie);
  if (dienst) query.set("dienst", dienst);
  const href = query.size
    ? `${offerteKnop.href}?${query.toString()}`
    : offerteKnop.href;

  return (
    <Sectie toon="donker" aria-labelledby="cta-kop">
      <div className="grid gap-10 lg:grid-cols-12 lg:items-end lg:gap-8">
        <div className="flex flex-col gap-5 lg:col-span-7">
          <h2
            id="cta-kop"
            className="text-4xl leading-kop tracking-tight sm:text-5xl lg:text-6xl"
          >
            {titel}
          </h2>
          <p className="max-w-[48ch] text-intro">
            {site.reactiebelofte}. Je spreekt direct met de vakman zelf.
          </p>
          {metBol ? <Acties href={href} links /> : null}
        </div>
        {metBol ? (
          <LogoBol className="mx-auto w-full max-w-44 sm:max-w-64 lg:col-span-5 lg:max-w-80" />
        ) : (
          <div className="lg:col-span-5">
            <Acties href={href} />
          </div>
        )}
      </div>
    </Sectie>
  );
}

/** De offerteknop met WhatsApp en bellen eronder. */
function Acties({ href, links = false }: { href: string; links?: boolean }) {
  return (
    <div
      className={cn(
        "flex flex-col items-stretch gap-4 sm:items-start",
        links ? "pt-2" : "lg:items-end",
      )}
    >
      <Knop
        href={href}
        variant="licht"
        grootte="groot"
        className="w-full sm:w-auto"
      >
        {offerteKnop.label}
        <PijlPictogram />
      </Knop>
      <div
        className={cn(
          "flex flex-wrap gap-x-6 gap-y-1",
          links ? null : "lg:justify-end",
        )}
      >
        <a
          href={whatsappLink("offerte-blok")}
          rel="nofollow"
          className={linkKlassen}
        >
          <BerichtPictogram />
          Stuur een WhatsApp
        </a>
        <a
          href={site.telefoon.link}
          {...telefoonKlik("offerte-blok")}
          className={linkKlassen}
        >
          <TelefoonPictogram />
          Bel {site.telefoon.weergave}
        </a>
      </div>
    </div>
  );
}
