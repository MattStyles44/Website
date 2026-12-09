import type { Metadata } from "next";
import { notFound } from "next/navigation";

import {
  AvgVerwijderen,
  dienstTekst,
  Kenmerken,
  KlantContactFormulier,
  MailAfhandelFormulier,
  NotitieFormulier,
  RegelLijst,
  SpamFormulier,
  StatusFormulier,
} from "@/components/beheer/aanvragen";
import { Mislukt, PaginaMelding } from "@/components/beheer/meldingen";
import {
  BeheerPagina,
  BeheerVlak,
  Geweigerd,
  NietIngesteld,
} from "@/components/beheer/omlijsting";
import { Knop } from "@/components/ui";
import { leesAanvraag } from "@/lib/beheer/aanvragen";
import {
  belLink,
  internationaalNummer,
  kanaalNaam,
  mailLink,
  whatsappLink,
} from "@/lib/beheer/contact";
import { titelMetMelding, veldFout } from "@/lib/beheer/meldingen";
import { aanvraagPad, beheerPaden, downloadPad } from "@/lib/beheer/paden";
import { aanvraagIdSchema } from "@/lib/beheer/schemas";
import { paginaToegang } from "@/lib/beheer/sessie";
import {
  eersteContact,
  formatMoment,
  logregelTekst,
  wieNaam,
} from "@/lib/beheer/weergave";
import { afspraakRegels, grootte, projectRegels } from "@/lib/offerte/regels";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Het korte nummer: de eerste acht tekens, zoals in de mail. */
function kortNummer(id: string): string {
  return id.slice(0, 8);
}

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  // Geen naam van de klant in de titel (die komt in de geschiedenis van de
  // browser); alleen het nummer.
  const { id } = await params;
  return {
    title: titelMetMelding(
      `Aanvraag ${kortNummer(id)}`,
      (await searchParams).melding,
    ),
  };
}

/**
 * Eén aanvraag: alle gegevens, bijlagen, status, notities, spam, de
 * mislukte mail en de tijdlijn uit het logboek. Per verzoek opgehaald met
 * de sessie van de beheerder: nooit uit een cache.
 */
export default async function AanvraagPagina({ params, searchParams }: Props) {
  const { id: ruwId } = await params;
  const toegang = await paginaToegang(aanvraagPad(ruwId));
  if (toegang.soort === "niet-ingesteld") return <NietIngesteld />;
  if (toegang.soort !== "beheerder") {
    return (
      <Geweigerd
        email={toegang.soort === "geweigerd" ? toegang.email : undefined}
      />
    );
  }

  const id = aanvraagIdSchema.safeParse(ruwId);
  if (!id.success) notFound();
  const uitkomst = await leesAanvraag(toegang.client, id.data);
  if (uitkomst.soort === "niet-gevonden") notFound();
  if (uitkomst.soort === "geen-toegang") {
    return <Geweigerd email={toegang.beheerder.email} />;
  }
  const { melding, verwijderen } = await searchParams;

  if (uitkomst.soort === "mislukt") {
    return (
      <BeheerPagina titel="Aanvraag" navigatie="aanvragen">
        <Mislukt>
          De aanvraag kon niet worden opgehaald. Laad de pagina opnieuw.
        </Mislukt>
        <div>
          <Knop href={beheerPaden.aanvragen} variant="secundair">
            Terug naar de aanvragen
          </Knop>
        </div>
      </BeheerPagina>
    );
  }

  const { regel, aanvraag, bijlagen, notities, logboek, namen } =
    uitkomst.detail;
  const nummer = internationaalNummer(aanvraag.telefoon);
  const contact = eersteContact(logboek);
  const mail = mailLink(
    aanvraag.email,
    `Je offerteaanvraag bij SignUp Reclame (${kortNummer(regel.id)})`,
  );

  return (
    <BeheerPagina
      titel={regel.naam}
      navigatie="aanvragen"
      intro={
        <div className="flex flex-col gap-3">
          <p>
            {dienstTekst(regel.categorie, regel.dienst)}. Ontvangen op{" "}
            <time dateTime={regel.ontvangen}>
              {formatMoment(regel.ontvangen)}
            </time>
            .
          </p>
          <Kenmerken regel={regel} />
        </div>
      }
    >
      <div>
        <Knop href={beheerPaden.aanvragen} variant="tekst">
          ← Terug naar de aanvragen
        </Knop>
      </div>
      <PaginaMelding code={melding} />

      {regel.mail_mislukt ? (
        <BeheerVlak label="Mail niet aangekomen">
          <h2 className="text-2xl">Mail niet aangekomen</h2>
          <p>
            De mail met deze aanvraag is niet bij SignUp aangekomen. Neem
            contact op met de klant, en markeer de mail daarna als afgehandeld.
            Dan stopt ook de waarschuwing op de server.
          </p>
          <MailAfhandelFormulier id={regel.id} />
        </BeheerVlak>
      ) : null}

      {regel.verdacht ? (
        <BeheerVlak label="Verdacht als spam">
          <h2 className="text-2xl">Verdacht als spam</h2>
          <p>
            Deze aanvraag staat apart als mogelijke spam en is daarom niet
            gemaild. Is het een echte aanvraag? Geef hem dan vrij.
          </p>
          <SpamFormulier id={regel.id} verdacht />
        </BeheerVlak>
      ) : null}

      <BeheerVlak label="Contact">
        <h2 className="text-2xl">Contact</h2>
        <RegelLijst
          regels={[
            { label: "Naam", waarde: aanvraag.naam },
            ...(aanvraag.bedrijfsnaam
              ? [{ label: "Bedrijf", waarde: aanvraag.bedrijfsnaam }]
              : []),
            { label: "E-mail", waarde: aanvraag.email },
            { label: "Telefoon", waarde: aanvraag.telefoon },
            { label: "Plaats", waarde: aanvraag.plaats },
            { label: "Aanvraagnummer", waarde: regel.id },
          ]}
        />
        <div className="flex flex-wrap gap-3">
          {mail ? (
            <Knop href={mail} variant="secundair">
              Mailen
            </Knop>
          ) : null}
          {nummer ? (
            <>
              <Knop href={belLink(nummer)} variant="secundair">
                Bellen
              </Knop>
              <Knop
                href={whatsappLink(nummer)}
                variant="secundair"
                target="_blank"
              >
                WhatsApp
                <span className="sr-only"> (opent in een nieuw tabblad)</span>
              </Knop>
            </>
          ) : null}
        </div>
        {/*
          Een vaste tip, geen melding na een klik: een klik op Mailen of
          Bellen is nog geen contact, en zo werkt het ook zonder JavaScript.
        */}
        <p className="text-inkt-zacht">
          Gemaild, gebeld of geappt? Leg het contact hieronder vast. Er wordt
          niets vanzelf vastgelegd.
        </p>
        <h3 className="text-xl">Klant gecontacteerd</h3>
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
          <dt className="font-semibold">Eerste contact</dt>
          <dd>
            {contact === undefined ? (
              "Nog geen contact vastgelegd."
            ) : (
              <>
                <time dateTime={contact.tijd}>
                  {formatMoment(contact.tijd)}
                </time>
                , via {kanaalNaam(contact.details.kanaal)}, door{" "}
                {wieNaam(contact.wie, namen)}
              </>
            )}
          </dd>
        </dl>
        <KlantContactFormulier
          id={regel.id}
          fout={veldFout(melding, "kanaal")}
        />
      </BeheerVlak>

      <BeheerVlak label="Aanvraag">
        <h2 className="text-2xl">Aanvraag</h2>
        <RegelLijst regels={projectRegels(aanvraag, { ontbrekend: true })} />
        <h3 className="text-xl">Afspraakverzoek</h3>
        <RegelLijst regels={afspraakRegels(aanvraag)} />
        <h3 className="text-xl">Toelichting</h3>
        {aanvraag.toelichting ? (
          <p className="break-words whitespace-pre-wrap">
            {aanvraag.toelichting}
          </p>
        ) : (
          <p className="text-inkt-zacht">Geen toelichting.</p>
        )}
      </BeheerVlak>

      <BeheerVlak label="Bijlagen">
        <h2 className="text-2xl">Bijlagen</h2>
        {bijlagen.length === 0 ? (
          <p className="text-inkt-zacht">Geen bijlagen.</p>
        ) : (
          <>
            <p className="text-inkt-zacht">
              Een bestand wordt gedownload, niet in de browser geopend.
            </p>
            <ul className="flex flex-col gap-3">
              {bijlagen.map((bijlage) => (
                <li key={bijlage.id}>
                  {/* Een gewone link, geen next/link: niets vooraf ophalen. */}
                  <a
                    href={downloadPad(regel.id, bijlage.id)}
                    rel="noreferrer"
                    className="font-semibold break-all text-blauw underline decoration-2 underline-offset-4 hover:text-navy"
                  >
                    {bijlage.naam}
                    <span className="sr-only"> downloaden</span>
                  </a>{" "}
                  <span className="text-inkt-zacht">
                    ({grootte(bijlage.bytes)})
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </BeheerVlak>

      <BeheerVlak label="Status">
        <h2 className="text-2xl">Status</h2>
        <StatusFormulier
          id={regel.id}
          status={regel.status}
          fout={veldFout(melding, "status")}
        />
      </BeheerVlak>

      <BeheerVlak label="Notities">
        <h2 className="text-2xl">Notities</h2>
        {notities.length === 0 ? (
          <p className="text-inkt-zacht">Nog geen notities.</p>
        ) : (
          <ol className="flex flex-col gap-4">
            {notities.map((notitie) => (
              <li
                key={notitie.id}
                className="flex flex-col gap-1 rounded-veld bg-vlak px-4 py-3"
              >
                <p className="text-sm text-inkt-zacht">
                  {wieNaam(notitie.auteur, namen)},{" "}
                  <time dateTime={notitie.aangemaakt}>
                    {formatMoment(notitie.aangemaakt)}
                  </time>
                </p>
                <p className="break-words whitespace-pre-wrap">
                  {notitie.tekst}
                </p>
              </li>
            ))}
          </ol>
        )}
        <NotitieFormulier
          id={regel.id}
          gebruiker={toegang.beheerder.gebruikerId}
          fout={veldFout(melding, "tekst")}
          gelukt={melding === "notitie-toegevoegd"}
        />
      </BeheerVlak>

      <BeheerVlak label="Tijdlijn">
        <h2 className="text-2xl">Tijdlijn</h2>
        <ol className="flex flex-col gap-3 border-l-4 border-vlak pl-5">
          <li>
            <time dateTime={regel.ontvangen} className="text-inkt-zacht">
              {formatMoment(regel.ontvangen)}
            </time>
            <br />
            Aanvraag ontvangen via de website
          </li>
          {logboek.map((log) => (
            <li key={log.id}>
              <time dateTime={log.tijd} className="text-inkt-zacht">
                {formatMoment(log.tijd)}
              </time>
              <br />
              {logregelTekst(log)}, door {wieNaam(log.wie, namen)}
            </li>
          ))}
        </ol>
      </BeheerVlak>

      {regel.verdacht ? null : (
        <BeheerVlak label="Spam">
          <h2 className="text-2xl">Spam</h2>
          <p>
            Is dit geen echte aanvraag? Markeer hem als spam. Hij staat dan niet
            meer tussen de gewone aanvragen, maar blijft te vinden met het
            filter Spam.
          </p>
          <div>
            <SpamFormulier id={regel.id} verdacht={false} />
          </div>
        </BeheerVlak>
      )}

      {/* Alleen voor een eigenaar; de server en de database weigeren anderen ook. */}
      {toegang.beheerder.rol === "eigenaar" ? (
        <section
          id="verwijderen"
          aria-label="Verwijderen op verzoek"
          className="flex scroll-mt-6 flex-col gap-6 rounded-kaart border-2 border-vlak bg-wit p-5 sm:p-8"
        >
          <h2 className="text-2xl">Verwijderen op verzoek van de klant</h2>
          <AvgVerwijderen
            id={regel.id}
            bevestigen={
              verwijderen === "bevestigen" || melding === "avg-bevestig"
            }
            fout={veldFout(melding, "bevestig")}
          />
        </section>
      ) : null}

      <div>
        <Knop href={beheerPaden.aanvragen} variant="secundair">
          Terug naar de aanvragen
        </Knop>
      </div>
    </BeheerPagina>
  );
}
