/**
 * De onderdelen van het dashboard met aanvragen (/beheer/aanvragen), als
 * Server Components. De formulieren werken zonder JavaScript: filters met
 * GET (in de URL), wijzigingen met POST naar de Server Actions, die daarna
 * doorsturen met een melding. Alleen de verzendknop draait in de browser.
 */
import Link from "next/link";
import type { ReactNode } from "react";

import {
  handelAanvraagMailAf,
  markeerAanvraagKlantGecontacteerd,
  verwijderAanvraagOpVerzoek,
  voegAanvraagNotitieToe,
  wijzigAanvraagStatus,
  wijzigAanvraagVerdacht,
} from "@/app/beheer/aanvragen/acties";
import { NotitieConcept } from "@/components/beheer/notitie-concept";
import { VerzendKnop } from "@/components/beheer/verzend-knop";
import { Knop } from "@/components/ui";
import {
  Invoer,
  Keuzelijst,
  Tekstvak,
  veldKlassen,
} from "@/components/ui/velden";
import { getCategorie, getDienst } from "@/content/diensten";
import { contactKanaalNamen, contactKanalen } from "@/lib/beheer/contact";
import type { AanvraagRegel } from "@/lib/beheer/aanvragen";
import {
  aanvraagStatussen,
  dienstGroepen,
  dienstKeuze,
  heeftExtraFilters,
  lijstAdres,
  perPagina,
  spamKeuzes,
  spamNamen,
  statusNamen,
  type AanvraagStatus,
  type Filters,
} from "@/lib/beheer/filters";
import {
  aanvraagPad,
  beheerPaden,
  verwijderBevestigPad,
} from "@/lib/beheer/paden";
import { maxNotitieLengte } from "@/lib/beheer/schemas";
import { formatKortMoment } from "@/lib/beheer/weergave";
import type { Regel } from "@/lib/offerte/regels";
import { cn } from "@/lib/utils";

const statusOpties = aanvraagStatussen.map((status) => ({
  waarde: status,
  label: statusNamen[status],
}));

/** De categorie en dienst als leesbare tekst. */
export function dienstTekst(categorie: string, dienst: string | null): string {
  const categorieNaam = getCategorie(categorie)?.naam ?? categorie;
  if (dienst === null) return categorieNaam;
  return `${categorieNaam}: ${getDienst(categorie, dienst)?.naam ?? dienst}`;
}

// Kenmerken -------------------------------------------------------------------

function Label({
  children,
  toon,
}: {
  children: ReactNode;
  toon: "rustig" | "sterk" | "waarschuwing";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-3 py-0.5 text-sm font-semibold",
        toon === "rustig" && "bg-vlak text-navy",
        toon === "sterk" && "bg-navy text-wit",
        toon === "waarschuwing" && "border-2 border-fout text-fout",
      )}
    >
      {children}
    </span>
  );
}

/** Status en kenmerken als labels: met tekst, niet alleen met kleur. */
export function Kenmerken({
  regel,
}: {
  regel: Pick<
    AanvraagRegel,
    "status" | "grote_klus" | "verdacht" | "mail_mislukt"
  >;
}) {
  return (
    <p className="flex flex-wrap gap-2">
      <Label toon="rustig">
        <span className="sr-only">Status: </span>
        {statusNamen[regel.status]}
      </Label>
      {regel.grote_klus ? <Label toon="sterk">Grote klus</Label> : null}
      {regel.verdacht ? (
        <Label toon="waarschuwing">Verdacht als spam</Label>
      ) : null}
      {regel.mail_mislukt ? (
        <Label toon="waarschuwing">Mail niet aangekomen</Label>
      ) : null}
    </p>
  );
}

// Filters ---------------------------------------------------------------------

function Vinkje({
  id,
  naam,
  waarde,
  label,
  aan,
}: {
  id: string;
  naam: string;
  waarde: string;
  label: string;
  aan: boolean;
}) {
  return (
    <div className="flex min-h-11 items-center gap-3">
      <input
        type="checkbox"
        id={id}
        name={naam}
        value={waarde}
        defaultChecked={aan}
        className="size-5 shrink-0 accent-blauw"
      />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

/** De keuzelijst met diensten, per categorie gegroepeerd. */
function DienstKeuze({ waarde }: { waarde: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label htmlFor="dienst" className="font-semibold">
        Dienst
      </label>
      <div className="relative">
        <select
          id="dienst"
          name="dienst"
          defaultValue={waarde}
          className={cn(veldKlassen, "cursor-pointer appearance-none pr-12")}
        >
          <option value="">Alle diensten</option>
          {dienstGroepen().map((groep) => (
            <optgroup key={groep.label} label={groep.label}>
              {groep.opties.map((optie) => (
                <option key={optie.waarde} value={optie.waarde}>
                  {optie.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="pointer-events-none absolute top-1/2 right-4 size-5 -translate-y-1/2 text-navy"
        >
          <path d="m5 7.5 5 5 5-5" />
        </svg>
      </div>
    </div>
  );
}

/**
 * Zoeken en filteren: een GET-formulier, dus de filters staan in de URL. De
 * key laat React het formulier opnieuw opbouwen als de filters wijzigen
 * (bijvoorbeeld na "Filters wissen"), zodat de velden kloppen.
 */
export function FilterFormulier({ filters }: { filters: Filters }) {
  return (
    <form
      key={lijstAdres("", { ...filters, pagina: 1 })}
      method="get"
      action={beheerPaden.aanvragen}
      role="search"
      aria-label="Aanvragen zoeken en filteren"
      className="flex flex-col gap-6"
    >
      <Invoer
        label="Zoeken"
        naam="q"
        type="search"
        hint="Op naam, bedrijf, e-mailadres, plaats of aanvraagnummer."
        defaultValue={filters.q}
        maxLength={100}
        autoComplete="off"
      />
      {/* De overige filters in een uitklapblok, zodat de lijst op een
          telefoon niet onder een lang formulier verdwijnt. Open als er een
          filter actief is. Werkt zonder JavaScript (gewone <details>). */}
      <details
        open={heeftExtraFilters(filters) || undefined}
        className="group rounded-veld border-2 border-vlak"
      >
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 py-2 font-semibold text-blauw hover:text-navy">
          <svg
            aria-hidden="true"
            focusable="false"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-5 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
          >
            <path d="m7.5 5 5 5-5 5" />
          </svg>
          Filters
          {heeftExtraFilters(filters) ? (
            <span className="font-normal text-inkt-zacht">(actief)</span>
          ) : null}
        </summary>
        <div className="grid gap-6 px-4 pt-2 pb-5 sm:grid-cols-2">
          <Keuzelijst
            label="Status"
            naam="status"
            opties={statusOpties}
            leeg="Alle statussen"
            defaultValue={filters.status ?? ""}
          />
          <DienstKeuze waarde={dienstKeuze(filters)} />
          <Invoer
            label="Ontvangen vanaf"
            naam="van"
            type="date"
            defaultValue={filters.van ?? ""}
          />
          <Invoer
            label="Ontvangen tot en met"
            naam="tot"
            type="date"
            defaultValue={filters.tot ?? ""}
          />
          <Keuzelijst
            label="Spam"
            naam="spam"
            opties={spamKeuzes.map((keuze) => ({
              waarde: keuze,
              label: spamNamen[keuze],
            }))}
            defaultValue={filters.spam}
          />
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-semibold">Alleen</legend>
            <Vinkje
              id="groot"
              naam="groot"
              waarde="ja"
              label="Grote klussen"
              aan={filters.groot}
            />
            <Vinkje
              id="mail"
              naam="mail"
              waarde="mislukt"
              label="Mail niet aangekomen"
              aan={filters.mail}
            />
          </fieldset>
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-3">
        <Knop type="submit">Filteren</Knop>
        <Knop href={beheerPaden.aanvragen} variant="tekst">
          Filters wissen
        </Knop>
      </div>
    </form>
  );
}

// Lijst -----------------------------------------------------------------------

/** De gevonden aanvragen: een lijst met per aanvraag een link en kenmerken. */
export function AanvraagLijst({ regels }: { regels: AanvraagRegel[] }) {
  return (
    <ol className="flex flex-col divide-y-2 divide-vlak">
      {regels.map((regel) => (
        <li
          key={regel.id}
          className="flex flex-col gap-2 py-5 first:pt-0 last:pb-0"
        >
          <h3 className="text-xl">
            <Link
              href={aanvraagPad(regel.id)}
              className="text-blauw underline decoration-2 underline-offset-4 hover:text-navy"
            >
              {regel.naam}
              {regel.bedrijf ? (
                <span className="font-normal"> · {regel.bedrijf}</span>
              ) : null}
            </Link>
          </h3>
          <Kenmerken regel={regel} />
          <p className="text-inkt-zacht">
            {dienstTekst(regel.categorie, regel.dienst)} · {regel.plaats} ·{" "}
            <time dateTime={regel.ontvangen}>
              {formatKortMoment(regel.ontvangen)}
            </time>
          </p>
        </li>
      ))}
    </ol>
  );
}

/** Vorige en volgende pagina, met de filters erbij. */
export function Paginering({
  filters,
  totaal,
}: {
  filters: Filters;
  totaal: number;
}) {
  const paginas = Math.max(1, Math.ceil(totaal / perPagina));
  if (paginas <= 1) return null;
  const pagina = Math.min(filters.pagina, paginas);
  return (
    <nav aria-label="Paginering" className="flex flex-wrap items-center gap-3">
      {pagina > 1 ? (
        <Knop
          href={lijstAdres(beheerPaden.aanvragen, {
            ...filters,
            pagina: pagina - 1,
          })}
          variant="secundair"
          rel="prev"
        >
          Vorige pagina
        </Knop>
      ) : null}
      <p>
        Pagina {pagina} van {paginas}
      </p>
      {pagina < paginas ? (
        <Knop
          href={lijstAdres(beheerPaden.aanvragen, {
            ...filters,
            pagina: pagina + 1,
          })}
          variant="secundair"
          rel="next"
        >
          Volgende pagina
        </Knop>
      ) : null}
    </nav>
  );
}

// Detail ----------------------------------------------------------------------

/** Label-waardeparen (uit src/lib/offerte/regels.ts) als lijst. */
export function RegelLijst({ regels }: { regels: Regel[] }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[minmax(10rem,auto)_1fr]">
      {regels.map((regel, index) => (
        <div key={`${index}-${regel.label}`} className="contents">
          <dt className="font-semibold">{regel.label}</dt>
          <dd className="break-words">{regel.waarde}</dd>
        </div>
      ))}
    </dl>
  );
}

function AanvraagVeld({ id }: { id: string }) {
  return <input type="hidden" name="aanvraag" value={id} />;
}

/**
 * De status wijzigen. `huidig` is de status die de pagina toont: de server
 * wijzigt alleen als die nog zo is (zie wijzigStatus).
 */
export function StatusFormulier({
  id,
  status,
  fout,
}: {
  id: string;
  status: AanvraagStatus;
  fout?: string;
}) {
  return (
    <form action={wijzigAanvraagStatus} className="flex flex-col gap-4">
      <AanvraagVeld id={id} />
      <input type="hidden" name="huidig" value={status} />
      <Keuzelijst
        label="Status"
        naam="status"
        opties={statusOpties}
        defaultValue={status}
        fout={fout}
        hint="De klant krijgt hier geen bericht van."
      />
      <div>
        <VerzendKnop>Status opslaan</VerzendKnop>
      </div>
    </form>
  );
}

/** Als spam markeren, of een verdachte aanvraag vrijgeven. */
export function SpamFormulier({
  id,
  verdacht,
}: {
  id: string;
  verdacht: boolean;
}) {
  return (
    <form action={wijzigAanvraagVerdacht}>
      <AanvraagVeld id={id} />
      <input type="hidden" name="huidig" value={verdacht ? "ja" : "nee"} />
      <input type="hidden" name="verdacht" value={verdacht ? "nee" : "ja"} />
      <VerzendKnop variant={verdacht ? "primair" : "secundair"}>
        {verdacht ? "Geen spam: vrijgeven" : "Markeren als spam"}
      </VerzendKnop>
    </form>
  );
}

export function NotitieFormulier({
  id,
  gebruiker,
  fout,
  gelukt,
}: {
  id: string;
  /** De ingelogde beheerder (voor het concept). */
  gebruiker: string;
  fout?: string;
  /** Of de pagina net "notitie toegevoegd" meldt (wist het concept). */
  gelukt: boolean;
}) {
  return (
    <form action={voegAanvraagNotitieToe} className="flex flex-col gap-4">
      <AanvraagVeld id={id} />
      <NotitieConcept
        veldId="tekst"
        gebruiker={gebruiker}
        aanvraag={id}
        gelukt={gelukt}
      />
      <Tekstvak
        label="Nieuwe notitie"
        naam="tekst"
        hint="Alleen voor beheerders. Een notitie is achteraf niet te wijzigen of te verwijderen."
        maxLength={maxNotitieLengte}
        fout={fout}
        verplicht
        rows={4}
      />
      <div>
        <VerzendKnop>Notitie toevoegen</VerzendKnop>
      </div>
    </form>
  );
}

const kanaalOpties = contactKanalen.map((kanaal) => ({
  waarde: kanaal,
  label: contactKanaalNamen[kanaal],
}));

/**
 * Vastleggen dat de klant is gesproken. Nooit automatisch (een klik op
 * Bellen of Mailen is nog geen gesprek); het eerste contact telt voor de
 * reactietijd op /beheer/cijfers. Werkt zonder JavaScript.
 */
export function KlantContactFormulier({
  id,
  fout,
}: {
  id: string;
  fout?: string;
}) {
  return (
    <form
      action={markeerAanvraagKlantGecontacteerd}
      aria-label="Contact met de klant vastleggen"
      className="flex flex-col gap-4"
    >
      <AanvraagVeld id={id} />
      <Keuzelijst
        label="Hoe had je contact?"
        naam="kanaal"
        opties={kanaalOpties}
        leeg="Kies hoe"
        verplicht
        fout={fout}
        hint="Leg het vast zodra je de klant echt hebt gesproken of een antwoord hebt gestuurd. Het eerste contact telt voor de reactietijd."
      />
      <div>
        <VerzendKnop>Klant gecontacteerd</VerzendKnop>
      </div>
    </form>
  );
}

export function MailAfhandelFormulier({ id }: { id: string }) {
  return (
    <form action={handelAanvraagMailAf}>
      <AanvraagVeld id={id} />
      <VerzendKnop>Mail als afgehandeld markeren</VerzendKnop>
    </form>
  );
}

/**
 * Verwijderen op verzoek van de klant (AVG), alleen voor een eigenaar. Twee
 * stappen, ook zonder JavaScript: eerst een link naar de bevestiging
 * (`?verwijderen=bevestigen`), dan dit formulier met een verplicht vinkje.
 * De server controleert rol en vinkje opnieuw; de database ook de rol.
 */
export function AvgVerwijderen({
  id,
  bevestigen,
  fout,
}: {
  id: string;
  /** Of de bevestigingsstap open staat. */
  bevestigen: boolean;
  fout?: string;
}) {
  if (!bevestigen) {
    return (
      <>
        <p>
          Vraagt de klant om zijn gegevens te verwijderen? Dan kun je deze
          aanvraag hier direct verwijderen, in plaats van te wachten tot de
          bewaartermijn van 12 maanden voorbij is.
        </p>
        <div>
          <Knop
            href={`${verwijderBevestigPad(id)}#verwijderen`}
            variant="secundair"
          >
            Aanvraag verwijderen…
          </Knop>
        </div>
      </>
    );
  }
  const foutId = "bevestig-fout";
  return (
    <form
      action={verwijderAanvraagOpVerzoek}
      aria-label="Aanvraag verwijderen op verzoek van de klant"
      className="flex flex-col gap-4 rounded-veld border-2 border-fout p-4 sm:p-6"
    >
      <AanvraagVeld id={id} />
      <h3 className="text-xl">Weet je het zeker?</h3>
      <p>Dit verwijdert direct en definitief:</p>
      <ul className="list-disc pl-6">
        <li>alle gegevens van deze aanvraag;</li>
        <li>de bijlagen en de notities;</li>
        <li>de kopie op de server van de website.</li>
      </ul>
      <p>
        Dit is niet terug te draaien. De maandtotalen (alleen aantallen) blijven
        staan. In het logboek staat daarna alleen dat jij een aanvraag met dit
        nummer hebt verwijderd, zonder gegevens van de klant. Staat de aanvraag
        ook in je mailbox? Verwijder de mail dan zelf.
      </p>
      <fieldset className="flex flex-col gap-2">
        <legend className="font-semibold">Bevestiging</legend>
        <div className="flex items-start gap-3">
          <input
            type="checkbox"
            id="bevestig"
            name="bevestig"
            value="ja"
            required
            aria-invalid={fout ? true : undefined}
            aria-describedby={fout ? foutId : undefined}
            className="mt-1 size-5 shrink-0 accent-blauw"
          />
          <label htmlFor="bevestig">
            De klant heeft gevraagd om verwijdering, en ik weet dat dit niet
            terug te draaien is.
          </label>
        </div>
        {fout ? (
          <p id={foutId} className="font-semibold text-fout">
            {fout}
          </p>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <VerzendKnop>Definitief verwijderen</VerzendKnop>
        <Knop href={aanvraagPad(id)} variant="tekst">
          Annuleren
        </Knop>
      </div>
    </form>
  );
}
