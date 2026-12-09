/**
 * De onderdelen van /beheer/cijfers, als Server Components zonder
 * JavaScript: vanaf `md` tabellen met een caption en kopcellen met scope,
 * daaronder per rij een kaart met een definitielijst (geen horizontaal
 * scrollen; op 640 px is een tabel met zes kolommen te krap). Opeenvolgende
 * maanden zonder gegevens staan samen op één regel. Balken in CSS; een balk staat altijd naast het getal als tekst
 * (en is voor schermlezers verborgen), zodat niets alleen met kleur of
 * lengte wordt gezegd. Getallen in de Nederlandse notatie (getalTekst).
 */
import type { ReactNode } from "react";

import { Knop } from "@/components/ui";
import { Keuzelijst } from "@/components/ui/velden";
import {
  doelPerMaand,
  maandenTussen,
  maandNaam,
  maandReeksNaam,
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
  getalTekst,
  procentTekst,
} from "@/lib/beheer/cijfer-weergave";
import { aanvraagStatussen, statusNamen } from "@/lib/beheer/filters";
import {
  groepeerMaanden,
  voorStart,
  type MaandRegel,
} from "@/lib/beheer/overzicht";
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
  /** De tekst naast de balk; standaard de waarde als getal. */
  children?: ReactNode;
}) {
  const breedte = max > 0 ? Math.min(100, (waarde / max) * 100) : 0;
  return (
    <div className="flex items-center gap-3">
      <span className="w-10 shrink-0 text-right font-semibold tabular-nums">
        {children ?? getalTekst(waarde)}
      </span>
      <span
        aria-hidden="true"
        className="relative h-4 min-w-0 flex-1 overflow-hidden rounded-full bg-vlak"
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

const tabelKlassen = "w-full border-collapse text-left";
const kopKlassen =
  "border-b-2 border-rand px-3 py-2 align-bottom font-semibold first:pl-0";
const celKlassen = "border-b border-vlak px-3 py-2 align-middle first:pl-0";
const titelKlassen = "font-display text-xl font-bold";

export interface Kolom {
  kop: string;
  /** Een korte uitleg onder de kop (in de tabel) of achter de term (kaart). */
  toelichting?: string;
  /** De kolom met een balk krijgt de meeste ruimte. */
  balk?: boolean;
}

export interface TabelRegel {
  sleutel: string;
  titel: ReactNode;
  ondertitel?: ReactNode;
  /** Eén cel per kolom; of `leeg` als er voor deze rij niets te tonen is. */
  cellen?: readonly ReactNode[];
  leeg?: ReactNode;
}

/**
 * Een tabel vanaf `md`, en daaronder dezelfde rijen als kaarten: per rij de
 * titel en een definitielijst met de koppen als termen. De versie die niet
 * past, is verborgen (display: none), dus ook voor schermlezers: er wordt
 * niets dubbel voorgelezen. De tabel heeft een caption (geen aria-label
 * ernaast); de kaartenlijst heet naar zijn eigen kop.
 */
export function CijferTabel({
  id,
  titel,
  rijKop,
  kolommen,
  regels,
}: {
  /** Uniek op de pagina: voor de kop van de kaartenlijst. */
  id: string;
  titel: string;
  rijKop: string;
  kolommen: readonly Kolom[];
  regels: readonly TabelRegel[];
}) {
  return (
    <>
      <table className={cn(tabelKlassen, "hidden md:table")}>
        <caption className={cn(titelKlassen, "mb-3 text-left")}>
          {titel}
        </caption>
        <thead>
          <tr>
            <th scope="col" className={kopKlassen}>
              {rijKop}
            </th>
            {kolommen.map((kolom) => (
              <th
                key={kolom.kop}
                scope="col"
                className={cn(kopKlassen, kolom.balk && "w-2/5")}
              >
                {kolom.kop}
                {kolom.toelichting ? (
                  <span className="block text-sm font-normal text-inkt-zacht">
                    {kolom.toelichting}
                  </span>
                ) : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {regels.map((regel) => (
            <tr key={regel.sleutel}>
              <th scope="row" className={cn(celKlassen, "font-normal")}>
                <span className="block font-semibold">{regel.titel}</span>
                {regel.ondertitel ? (
                  <span className="block text-sm text-inkt-zacht">
                    {regel.ondertitel}
                  </span>
                ) : null}
              </th>
              {regel.cellen === undefined ? (
                <td
                  colSpan={kolommen.length}
                  className={cn(celKlassen, "text-inkt-zacht")}
                >
                  {regel.leeg}
                </td>
              ) : (
                regel.cellen.map((cel, index) => (
                  <td
                    key={kolommen[index]?.kop ?? index}
                    className={cn(celKlassen, "tabular-nums")}
                  >
                    {cel}
                  </td>
                ))
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-col gap-3 md:hidden">
        <h3 id={`${id}-kop`} className={titelKlassen}>
          {titel}
        </h3>
        <ul aria-labelledby={`${id}-kop`} className="flex flex-col gap-3">
          {regels.map((regel) => (
            <li
              key={regel.sleutel}
              className="flex flex-col gap-2 rounded-veld border-2 border-vlak p-4"
            >
              <p>
                <span className="block font-semibold">{regel.titel}</span>
                {regel.ondertitel ? (
                  <span className="block text-sm text-inkt-zacht">
                    {regel.ondertitel}
                  </span>
                ) : null}
              </p>
              {regel.cellen === undefined ? (
                <p className="text-inkt-zacht">{regel.leeg}</p>
              ) : (
                <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2">
                  {kolommen.map((kolom, index) => (
                    <div key={kolom.kop} className="contents">
                      <dt className="text-inkt-zacht">
                        {kolom.kop}
                        {kolom.toelichting ? (
                          <span className="block text-sm">
                            {kolom.toelichting}
                          </span>
                        ) : null}
                      </dt>
                      <dd className="tabular-nums">{regel.cellen?.[index]}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          ))}
        </ul>
      </div>
    </>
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

const bronTeksten: Record<MaandRegel["bron"], string | undefined> = {
  live: undefined,
  vastgelegd: "vastgelegd",
  ontbreekt: "niet bewaard",
  "geen-gegevens": "geen gegevens",
};

const geenGegevensTekst = "Geen gegevens: van vóór de eerste aanvraag of klik.";

/** Eén regel voor een reeks maanden zonder gegevens. */
function geenGegevensRegel(van: string, tot: string): TabelRegel {
  return {
    sleutel: `geen-${van}-${tot}`,
    titel: maandReeksNaam(van, tot),
    ondertitel: "geen gegevens",
    leeg: geenGegevensTekst,
  };
}

export function MaandTabel({ maanden }: { maanden: readonly MaandRegel[] }) {
  const max = Math.max(
    doelPerMaand.max + 5,
    ...maanden.map((regel) => regel.cijfer?.aanvragen ?? 0),
  );
  return (
    <CijferTabel
      id="per-maand"
      titel="Aanvragen per maand"
      rijKop="Maand"
      kolommen={[
        {
          kop: "Aanvragen",
          toelichting: `lijntjes: doel ${doelPerMaand.min} tot ${doelPerMaand.max}`,
          balk: true,
        },
        { kop: "Grote klussen" },
        { kop: `Doel (${doelPerMaand.min}–${doelPerMaand.max})` },
        { kop: "Reactie binnen 24 uur" },
        { kop: "Spam (apart)" },
      ]}
      regels={groepeerMaanden(
        [...maanden].reverse(),
        (regel) => regel.maand,
        (regel) => regel.bron === "geen-gegevens",
      ).map((groep): TabelRegel => {
        if (groep.soort === "geen-gegevens") {
          return geenGegevensRegel(groep.van, groep.tot);
        }
        const { maand, bron, cijfer } = groep.item;
        return {
          sleutel: maand,
          titel: maandNaam(maand),
          ondertitel: bronTeksten[bron],
          ...(cijfer === undefined
            ? {
                leeg: "Geen cijfers: deze maand is niet vastgelegd.",
              }
            : {
                cellen: [
                  <Balk
                    key="aanvragen"
                    waarde={cijfer.aanvragen}
                    max={max}
                    markeringen={[doelPerMaand.min, doelPerMaand.max]}
                  />,
                  getalTekst(cijfer.groteKlussen),
                  <DoelTekst key="doel" maand={cijfer} />,
                  cijfer.reactieBeoordeeld === 0
                    ? "–"
                    : `${getalTekst(cijfer.reactieOpTijd)} van ${getalTekst(cijfer.reactieBeoordeeld)}`,
                  getalTekst(cijfer.spam),
                ],
              }),
        };
      })}
    />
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
    <CijferTabel
      id="per-dienst"
      titel="Per categorie en dienst"
      rijKop="Dienst"
      kolommen={[
        { kop: "Aanvragen", balk: true },
        { kop: "Grote klussen" },
        { kop: "Aandeel grote klussen" },
      ]}
      regels={diensten.map((regel) => ({
        sleutel: `${regel.categorie}/${regel.dienst ?? ""}`,
        titel:
          regel.dienst === null
            ? "Geen dienst gekozen"
            : dienstNaam(regel.categorie, regel.dienst),
        ondertitel: dienstNaam(regel.categorie, null),
        cellen: [
          <Balk key="aanvragen" waarde={regel.aanvragen} max={max} />,
          getalTekst(regel.groteKlussen),
          procentTekst(regel.groteKlussen / regel.aanvragen),
        ],
      }))}
    />
  );
}

// Status en conversie ---------------------------------------------------------

export function StatusTabel({ cijfers }: { cijfers: Cijfers }) {
  const max = Math.max(1, ...Object.values(cijfers.statussen));
  const { conversie } = cijfers;
  return (
    <div className="flex flex-col gap-4">
      <CijferTabel
        id="per-status"
        titel="Per status"
        rijKop="Status"
        kolommen={[{ kop: "Aanvragen", balk: true }]}
        regels={aanvraagStatussen.map((status) => ({
          sleutel: status,
          titel: statusNamen[status],
          cellen: [
            <Balk
              key="aanvragen"
              waarde={cijfers.statussen[status]}
              max={max}
            />,
          ],
        }))}
      />
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold">Conversie</dt>
        <dd>
          {conversie.n === 0 ? (
            "Nog geen afgeronde aanvragen (gewonnen of verloren)."
          ) : (
            <>
              <strong>{procentTekst(conversie.aandeel)}</strong>:{" "}
              {getalTekst(conversie.gewonnen)} gewonnen van{" "}
              {getalTekst(conversie.n)} afgerond (n = {getalTekst(conversie.n)},{" "}
              {getalTekst(conversie.verloren)} verloren)
            </>
          )}
        </dd>
        <dt className="font-semibold">Nog open</dt>
        <dd>
          {cijfers.open === 1
            ? "1 aanvraag"
            : `${getalTekst(cijfers.open)} aanvragen`}{" "}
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
            werkdagen ({getalTekst(reactie.opTijd)} van{" "}
            {getalTekst(reactie.beoordeeld)})
          </>
        )}
      </p>
      <CijferTabel
        id="reactie"
        titel="Eerste reactie"
        rijKop="Uitkomst"
        kolommen={[{ kop: "Aanvragen", balk: true }]}
        regels={[
          ...regels.map((regel) => ({
            sleutel: regel.label,
            titel: regel.label,
            cellen: [<Balk key="aanvragen" waarde={regel.waarde} max={max} />],
          })),
          {
            sleutel: "binnen-termijn",
            titel: "Nog binnen de termijn",
            ondertitel: "apart, telt nog niet mee",
            cellen: [
              <Balk key="aanvragen" waarde={reactie.binnenTermijn} max={max} />,
            ],
          },
        ]}
      />
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold">Mediane reactietijd</dt>
        <dd>
          {duurTekst(reactie.mediaanMs)}
          {reactie.mediaanMs === null ? null : " (werktijd)"}
        </dd>
      </dl>
      <p className="text-inkt-zacht">
        Eerste reactie: het eerste contact met de klant dat een beheerder na
        ontvangst vastlegt met de knop “Klant gecontacteerd” op de aanvraag. Een
        statuswijziging of notitie telt niet. Zonder vastgelegd contact telt een
        aanvraag als niet beantwoord, ook als je de klant wel sprak. Zaterdag en
        zondag tellen niet mee; feestdagen wel.
      </p>
    </div>
  );
}

// Klikken ---------------------------------------------------------------------

export function KlikOverzicht({
  klikken,
  start,
}: {
  klikken: KlikCijfers;
  /** De eerste maand met gegevens: maanden daarvóór zonder cijfers. */
  start: string | undefined;
}) {
  const max = Math.max(
    1,
    ...klikken.maanden.flatMap((maand) => [maand.whatsapp, maand.telefoon]),
  );
  return (
    <div className="flex flex-col gap-6">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold">WhatsApp</dt>
        <dd>{getalTekst(klikken.totaal.whatsapp)}</dd>
        <dt className="font-semibold">Telefoon</dt>
        <dd>{getalTekst(klikken.totaal.telefoon)}</dd>
      </dl>
      <CijferTabel
        id="klikken-per-maand"
        titel="Klikken per maand"
        rijKop="Maand"
        kolommen={[
          { kop: "WhatsApp", balk: true },
          { kop: "Telefoon", balk: true },
        ]}
        regels={groepeerMaanden(
          [...klikken.maanden].reverse(),
          (maand) => maand.maand,
          (maand) => voorStart(maand.maand, start),
        ).map((groep): TabelRegel =>
          groep.soort === "geen-gegevens"
            ? geenGegevensRegel(groep.van, groep.tot)
            : {
                sleutel: groep.item.maand,
                titel: maandNaam(groep.item.maand),
                cellen: [
                  <Balk
                    key="whatsapp"
                    waarde={groep.item.whatsapp}
                    max={max}
                  />,
                  <Balk
                    key="telefoon"
                    waarde={groep.item.telefoon}
                    max={max}
                  />,
                ],
              },
        )}
      />
      {klikken.plekken.length === 0 ? (
        <p>Nog geen klikken in deze periode.</p>
      ) : (
        <CijferTabel
          id="klikken-per-plek"
          titel="Per plek op de site"
          rijKop="Plek"
          kolommen={[{ kop: "Soort" }, { kop: "Klikken" }]}
          regels={klikken.plekken.map((regel) => ({
            sleutel: `${regel.soort}/${regel.plek}`,
            titel: klikPlekNamen[regel.plek] ?? regel.plek,
            cellen: [klikSoortNamen[regel.soort], getalTekst(regel.aantal)],
          }))}
        />
      )}
      <p className="text-inkt-zacht">
        Geteld zonder cookies en zonder gegevens van de bezoeker, alleen een
        aantal per dag en plek. Telefoon telt alleen met JavaScript; bots,
        vooraf geladen links en veel klikken achter elkaar tellen niet.
      </p>
    </div>
  );
}
