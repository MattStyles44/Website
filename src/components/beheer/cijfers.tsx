/**
 * De onderdelen van /beheer/cijfers, als Server Components zonder
 * JavaScript: tabellen met een caption en kopcellen met scope, en balken in
 * CSS. Een balk staat altijd naast het getal als tekst (en is voor
 * schermlezers verborgen), zodat niets alleen met kleur of lengte wordt
 * gezegd.
 */
import type { ReactNode } from "react";

import { Knop } from "@/components/ui";
import { Keuzelijst } from "@/components/ui/velden";
import {
  doelPerMaand,
  maandenTussen,
  maandNaam,
  vergelijkMetDoel,
  type Cijfers,
  type DienstCijfer,
  type KlikCijfers,
  type MaandCijfer,
  type Periode,
  type ReactieCijfers,
} from "@/lib/beheer/cijfers";
import {
  dienstNaam,
  duurTekst,
  procentTekst,
} from "@/lib/beheer/cijfer-weergave";
import { aanvraagStatussen, statusNamen } from "@/lib/beheer/filters";
import type { MaandRegel } from "@/lib/beheer/overzicht";
import { beheerPaden } from "@/lib/beheer/paden";
import { klikPlekNamen, klikSoortNamen } from "@/lib/klikken";
import { cn } from "@/lib/utils";

/** Een horizontale balk; de waarde staat ernaast als tekst. */
export function Balk({
  waarde,
  max,
  markeringen = [],
  children,
}: {
  waarde: number;
  max: number;
  /** Verticale lijntjes, bijv. de grenzen van het doel. */
  markeringen?: readonly number[];
  children: ReactNode;
}) {
  const breedte = max > 0 ? Math.min(100, (waarde / max) * 100) : 0;
  return (
    <div className="flex min-w-40 items-center gap-3">
      <span className="w-14 shrink-0 text-right font-semibold tabular-nums">
        {children}
      </span>
      <span
        aria-hidden="true"
        className="relative h-4 flex-1 overflow-hidden rounded-full bg-vlak"
      >
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-blauw"
          style={{ width: `${breedte}%` }}
        />
        {markeringen.map((plek) => (
          <span
            key={plek}
            className="absolute inset-y-0 w-0.5 bg-navy"
            style={{ left: `${Math.min(100, (plek / max) * 100)}%` }}
          />
        ))}
      </span>
    </div>
  );
}

/** Een tabel die op een smal scherm horizontaal scrolt, met toetsenbord. */
function TabelVlak({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="-mx-1 overflow-x-auto px-1 pb-1"
    >
      {children}
    </div>
  );
}

const tabelKlassen = "w-full border-collapse text-left";
const kopKlassen =
  "border-b-2 border-rand px-3 py-2 align-bottom font-semibold first:pl-0";
const celKlassen = "border-b border-vlak px-3 py-2 align-middle first:pl-0";

function Caption({ children }: { children: ReactNode }) {
  return (
    <caption className="mb-3 text-left font-display text-xl font-bold">
      {children}
    </caption>
  );
}

// Periode ---------------------------------------------------------------------

/** Kiezen welke maanden (GET, in de URL, ook zonder JavaScript). */
export function PeriodeFormulier({
  periode,
  bereik,
}: {
  periode: Periode;
  bereik: { vroegste: string; laatste: string };
}) {
  const opties = maandenTussen(bereik.vroegste, bereik.laatste)
    .reverse()
    .map((maand) => ({ waarde: maand, label: maandNaam(maand) }));
  return (
    <form
      key={`${periode.van}-${periode.tot}`}
      method="get"
      action={beheerPaden.cijfers}
      aria-label="Periode kiezen"
      className="flex flex-col gap-6"
    >
      <div className="grid gap-6 sm:grid-cols-2">
        <Keuzelijst
          label="Van"
          naam="van"
          opties={opties}
          defaultValue={periode.van}
        />
        <Keuzelijst
          label="Tot en met"
          naam="tot"
          opties={opties}
          defaultValue={periode.tot}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <Knop type="submit">Toon periode</Knop>
        <Knop href={beheerPaden.cijfers} variant="tekst">
          Laatste 12 maanden
        </Knop>
      </div>
    </form>
  );
}

// Per maand -------------------------------------------------------------------

const doelTeksten = {
  onder: "Onder het doel",
  binnen: "Binnen het doel",
  boven: "Boven het doel",
} as const;

function DoelTekst({ maand }: { maand: MaandCijfer }) {
  if (maand.lopend) {
    return <span className="text-inkt-zacht">Maand loopt nog</span>;
  }
  const uitkomst = vergelijkMetDoel(maand.aanvragen);
  return (
    <span className={cn(uitkomst === "onder" && "font-semibold")}>
      {doelTeksten[uitkomst]}
    </span>
  );
}

export function MaandTabel({ maanden }: { maanden: readonly MaandRegel[] }) {
  const max = Math.max(
    doelPerMaand.max + 5,
    ...maanden.map((regel) => regel.cijfer?.aanvragen ?? 0),
  );
  return (
    <TabelVlak label="Aanvragen per maand">
      <table className={tabelKlassen}>
        <Caption>Aanvragen per maand</Caption>
        <thead>
          <tr>
            <th scope="col" className={kopKlassen}>
              Maand
            </th>
            <th scope="col" className={cn(kopKlassen, "min-w-56")}>
              Aanvragen
              <span className="block text-sm font-normal text-inkt-zacht">
                lijntjes: doel {doelPerMaand.min} tot {doelPerMaand.max}
              </span>
            </th>
            <th scope="col" className={kopKlassen}>
              Grote klussen
            </th>
            <th scope="col" className={kopKlassen}>
              Doel ({doelPerMaand.min}–{doelPerMaand.max})
            </th>
            <th scope="col" className={kopKlassen}>
              Reactie binnen 24 uur
            </th>
            <th scope="col" className={kopKlassen}>
              Spam (apart)
            </th>
          </tr>
        </thead>
        <tbody>
          {[...maanden].reverse().map(({ maand, bron, cijfer }) => (
            <tr key={maand}>
              <th scope="row" className={cn(celKlassen, "font-normal")}>
                <span className="block font-semibold">{maandNaam(maand)}</span>
                {bron === "live" ? null : (
                  <span className="block text-sm text-inkt-zacht">
                    {bron === "vastgelegd" ? "vastgelegd" : "niet bewaard"}
                  </span>
                )}
              </th>
              {cijfer === undefined ? (
                <td colSpan={5} className={cn(celKlassen, "text-inkt-zacht")}>
                  Geen cijfers: deze maand is niet vastgelegd.
                </td>
              ) : (
                <>
                  <td className={celKlassen}>
                    <Balk
                      waarde={cijfer.aanvragen}
                      max={max}
                      markeringen={[doelPerMaand.min, doelPerMaand.max]}
                    >
                      {cijfer.aanvragen}
                    </Balk>
                  </td>
                  <td className={cn(celKlassen, "tabular-nums")}>
                    {cijfer.groteKlussen}
                  </td>
                  <td className={celKlassen}>
                    <DoelTekst maand={cijfer} />
                  </td>
                  <td className={cn(celKlassen, "tabular-nums")}>
                    {cijfer.reactieBeoordeeld === 0
                      ? "–"
                      : `${cijfer.reactieOpTijd} van ${cijfer.reactieBeoordeeld}`}
                  </td>
                  <td className={cn(celKlassen, "tabular-nums")}>
                    {cijfer.spam}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </TabelVlak>
  );
}

// Per dienst ------------------------------------------------------------------

export function DienstTabel({
  diensten,
}: {
  diensten: readonly DienstCijfer[];
}) {
  const max = Math.max(1, ...diensten.map((regel) => regel.aanvragen));
  return (
    <TabelVlak label="Aanvragen per dienst">
      <table className={tabelKlassen}>
        <Caption>Per categorie en dienst</Caption>
        <thead>
          <tr>
            <th scope="col" className={kopKlassen}>
              Dienst
            </th>
            <th scope="col" className={cn(kopKlassen, "min-w-48")}>
              Aanvragen
            </th>
            <th scope="col" className={kopKlassen}>
              Grote klussen
            </th>
            <th scope="col" className={kopKlassen}>
              Aandeel grote klussen
            </th>
          </tr>
        </thead>
        <tbody>
          {diensten.map((regel) => (
            <tr key={`${regel.categorie}/${regel.dienst ?? ""}`}>
              <th scope="row" className={cn(celKlassen, "font-normal")}>
                <span className="block font-semibold">
                  {regel.dienst === null
                    ? "Geen dienst gekozen"
                    : dienstNaam(regel.categorie, regel.dienst)}
                </span>
                <span className="block text-sm text-inkt-zacht">
                  {dienstNaam(regel.categorie, null)}
                </span>
              </th>
              <td className={celKlassen}>
                <Balk waarde={regel.aanvragen} max={max}>
                  {regel.aanvragen}
                </Balk>
              </td>
              <td className={cn(celKlassen, "tabular-nums")}>
                {regel.groteKlussen}
              </td>
              <td className={cn(celKlassen, "tabular-nums")}>
                {procentTekst(regel.groteKlussen / regel.aanvragen)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TabelVlak>
  );
}

// Status en conversie ---------------------------------------------------------

export function StatusTabel({ cijfers }: { cijfers: Cijfers }) {
  const max = Math.max(1, ...Object.values(cijfers.statussen));
  const { conversie } = cijfers;
  return (
    <div className="flex flex-col gap-4">
      <TabelVlak label="Aanvragen per status">
        <table className={tabelKlassen}>
          <Caption>Per status</Caption>
          <thead>
            <tr>
              <th scope="col" className={kopKlassen}>
                Status
              </th>
              <th scope="col" className={cn(kopKlassen, "min-w-48")}>
                Aanvragen
              </th>
            </tr>
          </thead>
          <tbody>
            {aanvraagStatussen.map((status) => (
              <tr key={status}>
                <th scope="row" className={cn(celKlassen, "font-semibold")}>
                  {statusNamen[status]}
                </th>
                <td className={celKlassen}>
                  <Balk waarde={cijfers.statussen[status]} max={max}>
                    {cijfers.statussen[status]}
                  </Balk>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TabelVlak>
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold">Conversie</dt>
        <dd>
          {conversie.n === 0 ? (
            "Nog geen afgeronde aanvragen (gewonnen of verloren)."
          ) : (
            <>
              <strong>{procentTekst(conversie.aandeel)}</strong>:{" "}
              {conversie.gewonnen} gewonnen van {conversie.n} afgerond (n ={" "}
              {conversie.n}, {conversie.verloren} verloren)
            </>
          )}
        </dd>
        <dt className="font-semibold">Nog open</dt>
        <dd>
          {cijfers.open === 1 ? "1 aanvraag" : `${cijfers.open} aanvragen`}{" "}
          (nieuw, in behandeling of offerte verstuurd; telt niet mee in de
          conversie)
        </dd>
      </dl>
    </div>
  );
}

// Reactietijd -----------------------------------------------------------------

export function ReactieOverzicht({ reactie }: { reactie: ReactieCijfers }) {
  const max = Math.max(1, reactie.beoordeeld, reactie.binnenTermijn);
  const regels = [
    { label: "Binnen 24 uur", waarde: reactie.opTijd },
    { label: "Later dan 24 uur", waarde: reactie.teLaat },
    {
      label: "Geen reactie, termijn verstreken",
      waarde: reactie.teLaatZonder,
    },
  ];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-intro">
        {reactie.beoordeeld === 0 ? (
          "Nog geen aanvragen waarvan de termijn voorbij is."
        ) : (
          <>
            <strong>{procentTekst(reactie.aandeel)}</strong> binnen 24 uur op
            werkdagen ({reactie.opTijd} van {reactie.beoordeeld})
          </>
        )}
      </p>
      <TabelVlak label="Reactietijd">
        <table className={tabelKlassen}>
          <Caption>Eerste reactie</Caption>
          <thead>
            <tr>
              <th scope="col" className={kopKlassen}>
                Uitkomst
              </th>
              <th scope="col" className={cn(kopKlassen, "min-w-48")}>
                Aanvragen
              </th>
            </tr>
          </thead>
          <tbody>
            {regels.map((regel) => (
              <tr key={regel.label}>
                <th scope="row" className={cn(celKlassen, "font-semibold")}>
                  {regel.label}
                </th>
                <td className={celKlassen}>
                  <Balk waarde={regel.waarde} max={max}>
                    {regel.waarde}
                  </Balk>
                </td>
              </tr>
            ))}
            <tr>
              <th scope="row" className={cn(celKlassen, "font-normal")}>
                <span className="block font-semibold">
                  Nog binnen de termijn
                </span>
                <span className="block text-sm text-inkt-zacht">
                  apart, telt nog niet mee
                </span>
              </th>
              <td className={celKlassen}>
                <Balk waarde={reactie.binnenTermijn} max={max}>
                  {reactie.binnenTermijn}
                </Balk>
              </td>
            </tr>
          </tbody>
        </table>
      </TabelVlak>
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold">Mediane reactietijd</dt>
        <dd>
          {duurTekst(reactie.mediaanMs)}
          {reactie.mediaanMs === null ? null : " (werktijd)"}
        </dd>
      </dl>
      <p className="text-inkt-zacht">
        Eerste reactie: de eerste statuswijziging of notitie van een beheerder
        na ontvangst. Zaterdag en zondag tellen niet mee; feestdagen wel.
      </p>
    </div>
  );
}

// Klikken ---------------------------------------------------------------------

export function KlikOverzicht({ klikken }: { klikken: KlikCijfers }) {
  const max = Math.max(
    1,
    ...klikken.maanden.flatMap((maand) => [maand.whatsapp, maand.telefoon]),
  );
  return (
    <div className="flex flex-col gap-6">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold">WhatsApp</dt>
        <dd>{klikken.totaal.whatsapp}</dd>
        <dt className="font-semibold">Telefoon</dt>
        <dd>{klikken.totaal.telefoon}</dd>
      </dl>
      <TabelVlak label="Klikken per maand">
        <table className={tabelKlassen}>
          <Caption>Klikken per maand</Caption>
          <thead>
            <tr>
              <th scope="col" className={kopKlassen}>
                Maand
              </th>
              <th scope="col" className={cn(kopKlassen, "min-w-48")}>
                WhatsApp
              </th>
              <th scope="col" className={cn(kopKlassen, "min-w-48")}>
                Telefoon
              </th>
            </tr>
          </thead>
          <tbody>
            {[...klikken.maanden].reverse().map((maand) => (
              <tr key={maand.maand}>
                <th scope="row" className={cn(celKlassen, "font-semibold")}>
                  {maandNaam(maand.maand)}
                </th>
                <td className={celKlassen}>
                  <Balk waarde={maand.whatsapp} max={max}>
                    {maand.whatsapp}
                  </Balk>
                </td>
                <td className={celKlassen}>
                  <Balk waarde={maand.telefoon} max={max}>
                    {maand.telefoon}
                  </Balk>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TabelVlak>
      {klikken.plekken.length === 0 ? (
        <p>Nog geen klikken in deze periode.</p>
      ) : (
        <TabelVlak label="Klikken per plek">
          <table className={tabelKlassen}>
            <Caption>Per plek op de site</Caption>
            <thead>
              <tr>
                <th scope="col" className={kopKlassen}>
                  Plek
                </th>
                <th scope="col" className={kopKlassen}>
                  Soort
                </th>
                <th scope="col" className={kopKlassen}>
                  Klikken
                </th>
              </tr>
            </thead>
            <tbody>
              {klikken.plekken.map((regel) => (
                <tr key={`${regel.soort}/${regel.plek}`}>
                  <th scope="row" className={cn(celKlassen, "font-semibold")}>
                    {klikPlekNamen[regel.plek] ?? regel.plek}
                  </th>
                  <td className={celKlassen}>{klikSoortNamen[regel.soort]}</td>
                  <td className={cn(celKlassen, "tabular-nums")}>
                    {regel.aantal}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TabelVlak>
      )}
      <p className="text-inkt-zacht">
        Geteld zonder cookies en zonder gegevens van de bezoeker, alleen een
        aantal per dag en plek. Telefoon telt alleen met JavaScript; bots,
        vooraf geladen links en veel klikken achter elkaar tellen niet.
      </p>
    </div>
  );
}
