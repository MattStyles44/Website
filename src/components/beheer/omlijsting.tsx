import Link from "next/link";
import type { ReactNode } from "react";

import { uitloggen, uitloggenOveral } from "@/app/beheer/acties";
import { WisConceptenBijUitloggen } from "@/components/beheer/wis-concepten";
import { Knop, Logo } from "@/components/ui";
import { beheerPaden } from "@/lib/beheer/paden";
import { cn } from "@/lib/utils";

/** De kop van de beheeromgeving: logo en het woord "Beheer", geen menu. */
export function BeheerKop() {
  return (
    <header className="border-b-2 border-vlak bg-wit">
      <a
        href="#inhoud"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-full focus:bg-navy focus:px-5 focus:font-semibold focus:text-wit"
      >
        Naar de inhoud
      </a>
      <div className="mx-auto flex w-full max-w-3xl items-center gap-4 px-4 py-3 sm:px-6">
        <Link
          href={beheerPaden.start}
          className="inline-flex min-h-11 shrink-0 items-center gap-3 rounded-lg"
        >
          <Logo className="h-auto w-28" />
          <span className="font-display text-xl font-bold">Beheer</span>
        </Link>
      </div>
    </header>
  );
}

const navigatieItems = [
  { sleutel: "start", label: "Start", href: beheerPaden.start },
  { sleutel: "aanvragen", label: "Aanvragen", href: beheerPaden.aanvragen },
  { sleutel: "cijfers", label: "Cijfers", href: beheerPaden.cijfers },
  { sleutel: "hulp", label: "Hulp", href: beheerPaden.hulp },
] as const;

export type NavigatieItem = (typeof navigatieItems)[number]["sleutel"];

/**
 * De navigatie van het beheer, alleen op pagina's voor een ingelogde
 * beheerder. Het huidige onderdeel krijgt `aria-current`.
 */
export function BeheerNavigatie({ huidig }: { huidig: NavigatieItem }) {
  return (
    <nav aria-label="Beheer">
      <ul className="flex flex-wrap gap-x-2 gap-y-1">
        {navigatieItems.map((item) => (
          <li key={item.sleutel}>
            <Link
              href={item.href}
              aria-current={item.sleutel === huidig ? "page" : undefined}
              className="inline-flex min-h-11 items-center rounded-full px-4 font-semibold text-blauw underline-offset-4 hover:text-navy hover:underline aria-[current=page]:bg-vlak aria-[current=page]:text-navy"
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Eén pagina in /beheer: de enige h1, en de inhoud eronder. */
export function BeheerPagina({
  titel,
  intro,
  navigatie,
  breed = false,
  children,
}: {
  titel: string;
  intro?: ReactNode;
  /** Met navigatie: het huidige onderdeel (alleen voor beheerders). */
  navigatie?: NavigatieItem;
  /** Een bredere pagina, voor tabellen. */
  breed?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full flex-col gap-8 px-4 py-10 sm:px-6 sm:py-14",
        breed ? "max-w-5xl" : "max-w-3xl",
      )}
    >
      {navigatie ? <BeheerNavigatie huidig={navigatie} /> : null}
      <div className="flex flex-col gap-3">
        <h1 className="text-4xl leading-kop tracking-tight sm:text-5xl">
          {titel}
        </h1>
        {intro ? <div className="max-w-[60ch] text-intro">{intro}</div> : null}
      </div>
      {children}
    </div>
  );
}

/** Een vlak met een rand, voor een formulier of een blok gegevens. */
export function BeheerVlak({
  children,
  label,
}: {
  children: ReactNode;
  label?: string;
}) {
  return (
    <section
      aria-label={label}
      className="flex flex-col gap-6 rounded-kaart border-2 border-vlak bg-wit p-5 sm:p-8"
    >
      {children}
    </section>
  );
}

/** Zonder SUPABASE_URL en SUPABASE_PUBLISHABLE_KEY: geen beheer, geen crash. */
export function NietIngesteld() {
  return (
    <BeheerPagina
      titel="Beheer is niet ingesteld"
      intro="Het beheer van de website is op deze server nog niet ingesteld. Inloggen kan daarom niet."
    >
      <div>
        <Knop href="/" variant="secundair">
          Naar de website
        </Knop>
      </div>
    </BeheerPagina>
  );
}

/** Uitloggen, en eventueel op alle apparaten tegelijk. */
export function UitlogKnoppen({ overal = false }: { overal?: boolean }) {
  return (
    <div className="flex flex-wrap gap-3">
      <form action={uitloggen}>
        <WisConceptenBijUitloggen />
        <Knop type="submit" variant="secundair">
          Uitloggen
        </Knop>
      </form>
      {overal ? (
        <form action={uitloggenOveral}>
          <WisConceptenBijUitloggen />
          <Knop type="submit" variant="tekst">
            Uitloggen op alle apparaten
          </Knop>
        </form>
      ) : null}
    </div>
  );
}

/**
 * Ingelogd met code-app, maar geen (actieve) beheerder. Geen gegevens, alleen
 * de mogelijkheid om uit te loggen.
 */
export function Geweigerd({ email }: { email: string | undefined }) {
  return (
    <BeheerPagina
      titel="Geen toegang"
      intro={
        <p>
          {email ? (
            <>
              Je bent ingelogd als <strong>{email}</strong>, maar dit account
              heeft geen toegang tot het beheer.
            </>
          ) : (
            "Dit account heeft geen toegang tot het beheer."
          )}{" "}
          Denk je dat dit niet klopt? Vraag het dan aan een eigenaar.
        </p>
      }
    >
      <UitlogKnoppen />
    </BeheerPagina>
  );
}
