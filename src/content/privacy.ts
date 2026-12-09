/**
 * De privacyverklaring op /privacy. Alleen wat in de code en in docs/ staat;
 * wat nog niet bekend is (zie README, "Open points (phase 6)"), staat er
 * bewust niet in. Pas de tekst hier aan, niet in de pagina, en zet dan ook
 * `bijgewerkt` op de nieuwe datum.
 *
 * Bronnen: het offerteformulier (src/lib/offerte/aanvraag.ts en uploads.ts),
 * de opslag en bewaartermijnen (src/lib/offerte/opslag.ts, supabase/
 * migrations), mail via Resend (src/lib/mail), de klikteller
 * (src/lib/klikken.ts), docs/processen.md (Supabase in Frankfurt, e-mail bij
 * MXroute) en de bedrijfsgegevens in src/content/site.ts.
 */
import { bewaarMaanden } from "@/lib/offerte/opslag";

import { site, vestiging } from "./site";

export interface PrivacyBlok {
  /** Een id voor de kop (anker en aria-labelledby). */
  id: string;
  titel: string;
  alineas?: readonly string[];
  lijst?: readonly string[];
  /** Een alinea na de lijst. */
  slot?: readonly string[];
}

const adres =
  vestiging === undefined
    ? undefined
    : `${vestiging.straat}, ${vestiging.postcode} ${vestiging.plaats}`;

/**
 * Hoe lang de mails in de mailbox en de back-ups bewaard blijven. Nog niet
 * vastgesteld (open punt in README): zolang dit `undefined` is, noemt de
 * verklaring geen termijn. Vul het in als zin, bijvoorbeeld
 * "Mails bewaren we … en back-ups …".
 */
const mailEnBackupTermijn: string | undefined = undefined;

const contactRegels = [
  `E-mail: ${site.email}`,
  `Telefoon: ${site.telefoon.weergave}`,
  ...(adres === undefined ? [] : [`Post: ${site.naam}, ${adres}`]),
];

export const privacyVerklaring = {
  /** Datum van de laatste wijziging (JJJJ-MM-DD). */
  bijgewerkt: "2026-12-09",
  intro: `Via deze website kun je ${site.naam} een offerteaanvraag sturen. Daarvoor vragen we een paar gegevens. Hier lees je welke, waarvoor we ze gebruiken, wie ze te zien krijgt en hoe lang we ze bewaren.`,
  blokken: [
    {
      id: "wie",
      titel: "Wie we zijn",
      alineas: [
        `${site.naam} is verantwoordelijk voor de gegevens die je via deze website verstuurt.`,
      ],
      lijst: [
        site.naam,
        ...(adres === undefined ? [] : [adres]),
        `KvK-nummer: ${site.kvk}`,
        `E-mail: ${site.email}`,
      ],
    },
    {
      id: "welke",
      titel: "Welke gegevens we krijgen",
      alineas: [
        "Als je het offerteformulier verstuurt, krijgen we wat je invult:",
      ],
      lijst: [
        "je naam, e-mailadres, telefoonnummer en plaats;",
        "de naam van je bedrijf, als je die invult;",
        "de dienst die je kiest en de vakvragen die daarbij horen, zoals merk, model en bouwjaar van een voertuig, maten, ondergrond of montagehoogte;",
        "je toelichting;",
        "een afspraakverzoek, als je dat doet: de voorkeursdag, ochtend of middag, op locatie of in de werkplaats, en het adres als het op locatie is;",
        "de bestanden die je meestuurt, zoals een logo of foto's (EPS, AI, PDF, JPG of PNG).",
      ],
      slot: [
        "Vul in de toelichting en in je bestanden alleen in wat nodig is voor de offerte.",
        "Om misbruik van het formulier te voorkomen, kijkt de server hoeveel aanvragen er per IP-adres en per e-mailadres binnenkomen. Je IP-adres wordt daarvoor alleen kort in het werkgeheugen van de server gebruikt en niet bewaard.",
      ],
    },
    {
      id: "waarvoor",
      titel: "Waarvoor we ze gebruiken",
      alineas: [
        "We gebruiken je gegevens alleen om je aanvraag te behandelen: om contact met je op te nemen, een offerte op maat te maken en een afspraak te plannen. Dat doen we omdat jij erom vraagt (de AVG noemt dat: nodig om op jouw verzoek een overeenkomst voor te bereiden).",
        "Je krijgt direct een bevestiging per e-mail, met een samenvatting van je aanvraag. We sturen je geen nieuwsbrief of reclame, en we verkopen je gegevens niet.",
        "Het tegengaan van misbruik van het formulier doen we vanuit ons gerechtvaardigd belang: een website die werkt en niet volloopt met spam.",
      ],
    },
    {
      id: "ontvangers",
      titel: "Wie je gegevens te zien krijgt",
      alineas: [
        `Binnen ${site.naam} zien alleen de eigenaar en medewerkers je aanvraag. Zij loggen in met een wachtwoord en een tweede stap (een code-app).`,
        "Voor de techniek werken we met deze partijen. Zij verwerken je gegevens alleen in onze opdracht:",
      ],
      lijst: [
        "onze hostingpartij (servers in de EU): daar draait de website en wordt elke aanvraag met de bestanden eerst bewaard;",
        "Resend: verstuurt de mail met je aanvraag naar ons en de bevestiging naar jou;",
        "MXroute: onze e-mailprovider, waar de mail met je aanvraag binnenkomt;",
        "Supabase (servers in Frankfurt, Duitsland): de beheeromgeving waarin we aanvragen bekijken en opvolgen, met de bestanden en onze interne notities.",
      ],
      slot: [
        "De teksten en projectfoto's op de site komen uit ons contentsysteem (Sanity). Dat krijgt geen gegevens die je via het formulier verstuurt.",
      ],
    },
    {
      id: "bewaren",
      titel: "Hoe lang we ze bewaren",
      lijst: [
        `Je aanvraag en je bestanden op de website en in de beheeromgeving: ${bewaarMaanden} maanden na ontvangst. Daarna verwijdert de website ze automatisch. In de beheeromgeving gebeurt dat per kalendermaand, dus uiterlijk een maand later.`,
        "Het logboek van de beheeromgeving (wie wanneer de status wijzigde of een notitie toevoegde): 24 maanden. Daarin staan geen naam of contactgegevens van jou, alleen het nummer van de aanvraag.",
        "Totalen per maand, zoals het aantal aanvragen per dienst: langer, maar dat zijn alleen aantallen, zonder gegevens van jou.",
      ],
      slot: [
        [
          `Je aanvraag komt ook per e-mail binnen in de mailbox van ${site.naam}, en van de server worden back-ups gemaakt. Daarin staat je aanvraag dus ook; die kopieën vallen niet onder het automatisch verwijderen na ${bewaarMaanden} maanden.`,
          mailEnBackupTermijn,
        ]
          .filter((zin) => zin !== undefined)
          .join(" "),
      ],
    },
    {
      id: "cookies",
      titel: "Cookies en klikken",
      alineas: [
        "Deze website gebruikt geen cookies om je te volgen, en geen advertentie- of analysediensten.",
        "We tellen wel hoe vaak er op de knoppen voor WhatsApp en bellen wordt geklikt, en op welke plek op de site. Dat gebeurt zonder cookies: we bewaren alleen een aantal per dag, geen IP-adres, apparaat of andere gegevens van jou.",
        "Klik je op WhatsApp of op een route in Google Maps, dan ga je naar die dienst. Daar gelden de privacyregels van die dienst.",
      ],
    },
    {
      id: "beveiliging",
      titel: "Beveiliging",
      alineas: [
        "De website gebruikt een beveiligde verbinding (https). De beheeromgeving is alleen toegankelijk voor wie we uitnodigen, met een wachtwoord en een code uit een code-app. In een logboek staat wie wat deed; dat logboek is niet te wijzigen.",
      ],
    },
    {
      id: "rechten",
      titel: "Jouw rechten",
      alineas: ["Je mag ons altijd vragen om:"],
      lijst: [
        "de gegevens in te zien die we van je hebben;",
        "gegevens te verbeteren die niet kloppen;",
        "je gegevens te verwijderen;",
        "het gebruik van je gegevens te beperken, of er bezwaar tegen te maken;",
        "je gegevens te krijgen in een gangbaar bestandsformaat.",
      ],
      slot: [
        "Stuur je verzoek naar ons (zie hieronder). We reageren binnen een maand. Om zeker te weten dat het om jouw gegevens gaat, kunnen we je vragen het verzoek te sturen vanaf het e-mailadres van je aanvraag.",
        "Ben je niet tevreden over hoe we met je gegevens omgaan? Laat het ons weten. Je kunt ook een klacht indienen bij de Autoriteit Persoonsgegevens (autoriteitpersoonsgegevens.nl).",
      ],
    },
    {
      id: "contact",
      titel: "Contact",
      alineas: [
        "Vragen over je gegevens of over deze verklaring? Neem contact op:",
      ],
      lijst: contactRegels,
    },
  ] as readonly PrivacyBlok[],
} as const;
