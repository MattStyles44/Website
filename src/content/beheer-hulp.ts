/**
 * De handleiding van het beheer (/beheer/hulp): hoe je inlogt, aanvragen
 * opvolgt en wat je doet bij een storing. Hier staat de tekst, zodat die
 * aan te passen is zonder de pagina te wijzigen.
 *
 * Houd de namen van knoppen en velden gelijk aan wat er in het beheer staat
 * (tests/beheer-hulp.test.ts controleert de belangrijkste). Schrijf kort, met
 * je/jij, en alleen wat het beheer echt doet.
 */
import { doelPerMaand } from "@/lib/beheer/cijfers";
import { contactKanaalNamen } from "@/lib/beheer/contact";
import { spamNamen, statusNamen } from "@/lib/beheer/filters";
import { beheerPaden } from "@/lib/beheer/paden";

export type HulpBlok =
  | { soort: "tekst"; tekst: string }
  /** Genummerde stappen, in deze volgorde. */
  | { soort: "stappen"; stappen: readonly string[] }
  | { soort: "lijst"; punten: readonly string[] };

export interface HulpOnderdeel {
  /** Het anker op de pagina (#id). */
  id: string;
  titel: string;
  /** Alleen een eigenaar kan dit; de pagina zegt dat erbij. */
  alleenEigenaar?: boolean;
  blokken: readonly HulpBlok[];
  /** Een link naar de plek in het beheer waar het gebeurt. */
  link?: { tekst: string; href: string };
}

/** ‘Telefoon’, ‘E-mail’, ‘WhatsApp’ of ‘Op locatie of in de werkplaats’. */
const kanalen = Object.values(contactKanaalNamen)
  .map((naam) => `‘${naam}’`)
  .join(", ")
  .replace(/, (‘[^‘]+’)$/, " of $1");
const statussen = Object.values(statusNamen).join(", ");

export const beheerHulp = {
  titel: "Hulp",
  intro:
    "Hoe je het beheer gebruikt, stap voor stap. Kom je er niet uit, vraag het dan aan een eigenaar of aan de ontwikkelaar van de website.",
  onderdelen: [
    {
      id: "inloggen",
      titel: "Inloggen en de code-app",
      blokken: [
        {
          soort: "tekst",
          tekst:
            "Inloggen gaat in twee stappen: je wachtwoord en een code uit een code-app op je telefoon. Zonder die code kom je er niet in, ook niet met het goede wachtwoord.",
        },
        {
          soort: "stappen",
          stappen: [
            "Ga naar www.sign-up.nl/beheer en vul je e-mailadres en wachtwoord in.",
            "Open de code-app op je telefoon en vul de code in die bij SignUp Reclame beheer staat.",
            "Na 12 uur log je opnieuw in.",
          ],
        },
        {
          soort: "lijst",
          punten: [
            "Een code-app is bijvoorbeeld Google Authenticator, Microsoft Authenticator of de app van je wachtwoordbeheerder. Je koppelt hem één keer, na je uitnodiging.",
            "Wachtwoord vergeten? Klik bij het inloggen op ‘Wachtwoord vergeten’. Je krijgt een mail met een link. Die werkt één keer en een uur lang.",
            "Klaar? Log uit, zeker op een computer die je met anderen deelt. Op Start staat ook ‘Uitloggen op alle apparaten’.",
            "Na 5 foute codes binnen een uur word je overal uitgelogd en krijg je een mail. Was jij dat niet? Dan kent iemand misschien je wachtwoord: wijzig het meteen en meld het aan een eigenaar.",
          ],
        },
      ],
      link: { tekst: "Wachtwoord wijzigen", href: beheerPaden.wachtwoord },
    },
    {
      id: "nieuwe-telefoon",
      titel: "Nieuwe telefoon of telefoon kwijt",
      blokken: [
        {
          soort: "tekst",
          tekst:
            "De code-app staat op je telefoon. Er zijn geen reservecodes. Zo kom je weer binnen:",
        },
        {
          soort: "stappen",
          stappen: [
            "Heb je je oude telefoon nog? Kijk of je code-app de codes kan overzetten naar je nieuwe telefoon. Lukt dat, dan ben je klaar.",
            "Lukt dat niet, vraag dan een eigenaar om je code-app te verwijderen. Dat kan alleen in het dashboard van Supabase (Authentication, Users, jouw account, MFA factors). Daarvoor heeft die eigenaar een eigen account bij Supabase nodig; dat wordt bij de livegang geregeld. Heeft geen eigenaar dat, of ben jij de enige eigenaar, vraag het dan aan de ontwikkelaar.",
            "Klik daarna bij het inloggen op ‘Wachtwoord vergeten’ en vraag een link aan.",
            "Open de link uit de mail, kies een wachtwoord en koppel de code-app op je nieuwe telefoon.",
          ],
        },
        {
          soort: "tekst",
          tekst:
            "Telefoon gestolen? Laat de code-app dan meteen verwijderen en kies een nieuw wachtwoord.",
        },
      ],
    },
    {
      id: "aanvragen",
      titel: "Aanvragen bekijken en filteren",
      blokken: [
        {
          soort: "tekst",
          tekst:
            "Op Start zie je wat aandacht vraagt: nieuwe aanvragen, aanvragen waarvan de mail niet aankwam en nieuwe aanvragen die verdacht zijn als spam. Klik erop voor de lijst.",
        },
        {
          soort: "lijst",
          punten: [
            "Onder Aanvragen staan alle aanvragen, de nieuwste bovenaan, 25 per pagina. Een grote klus heeft een label.",
            "Zoeken gaat op naam, bedrijf, e-mailadres, plaats en aanvraagnummer. Op telefoonnummer zoeken kan niet.",
            "Klik op Filters voor status, dienst, de periode (ontvangen vanaf en tot en met), spam, en alleen grote klussen of alleen aanvragen waarvan de mail niet aankwam. Klik daarna op Filteren.",
            "De filters staan in het adres van de pagina. Een gefilterde lijst kun je dus als bladwijzer bewaren.",
            "Klik op een aanvraag voor alle gegevens, de vragen per dienst, de bijlagen, de status, de notities en de tijdlijn.",
          ],
        },
      ],
      link: { tekst: "Naar de aanvragen", href: beheerPaden.aanvragen },
    },
    {
      id: "status",
      titel: "Status",
      blokken: [
        {
          soort: "tekst",
          tekst: `Elke aanvraag heeft een status: ${statussen}. Kies de nieuwe status en klik op Status opslaan.`,
        },
        {
          soort: "lijst",
          punten: [
            "De klant krijgt geen mail als je de status wijzigt.",
            "Wijzigde een collega de status net? Dan krijg je een melding en wordt er niets overschreven. Kijk wat er nu staat en kies opnieuw.",
            "Gewonnen en Verloren tellen mee voor de conversie bij Cijfers.",
          ],
        },
      ],
    },
    {
      id: "notities",
      titel: "Notities",
      blokken: [
        {
          soort: "tekst",
          tekst:
            "Onder Notities schrijf je wat je met de klant hebt afgesproken of wat een collega moet weten. Klik op Notitie toevoegen.",
        },
        {
          soort: "lijst",
          punten: [
            "Een notitie staat er met je naam en de tijd. Wijzigen of verwijderen kan niet.",
            "Schrijf alleen op wat nodig is voor de offerte en de opdracht.",
            "Een half geschreven notitie blijft bewaard als je de pagina herlaadt, zolang je het tabblad open laat.",
          ],
        },
      ],
    },
    {
      id: "klant-gecontacteerd",
      titel: "Klant gecontacteerd",
      blokken: [
        {
          soort: "tekst",
          tekst: `Heb je de klant gesproken of geantwoord? Leg dat vast bij Contact: kies bij ‘Hoe had je contact?’ ${kanalen}, en klik op Klant gecontacteerd.`,
        },
        {
          soort: "lijst",
          punten: [
            "Het eerste contact telt voor de belofte ‘reactie binnen 24 uur op werkdagen’ bij Cijfers.",
            "Een klik op Mailen, Bellen of WhatsApp legt niets vast. Alleen de knop Klant gecontacteerd telt.",
            "Je kunt elk contact vastleggen. Voor de reactietijd telt alleen het eerste.",
          ],
        },
      ],
    },
    {
      id: "bijlagen",
      titel: "Bijlagen",
      blokken: [
        {
          soort: "lijst",
          punten: [
            "Bestanden van de klant staan bij de aanvraag onder Bijlagen. Klik op een bestand om het te downloaden. Het opent niet in de browser.",
            "Lukt een download niet? Klik dan opnieuw: elke klik maakt een nieuwe, kortlopende downloadlink.",
            "In het beheer worden bijlagen na 12 maanden verwijderd, samen met de aanvraag. Bewaar ze op je eigen computer niet langer dan nodig.",
          ],
        },
      ],
    },
    {
      id: "spam",
      titel: "Spam",
      blokken: [
        {
          soort: "tekst",
          tekst:
            "Een aanvraag die op spam lijkt, staat apart en is niet gemaild. In de lijst zie je die standaard niet.",
        },
        {
          soort: "lijst",
          punten: [
            `Bekijken: kies bij Filters onder Spam ‘${spamNamen.alleen}’ of ‘${spamNamen.alle}’.`,
            "Toch een echte aanvraag? Open hem en klik op ‘Geen spam: vrijgeven’. Neem dan zelf contact op met de klant: de aanvraag is niet gemaild.",
            "Een onzinaanvraag? Klik op ‘Markeren als spam’. Hij verdwijnt uit de gewone lijst. Na 12 maanden wordt hij verwijderd, net als de rest.",
          ],
        },
      ],
    },
    {
      id: "mislukte-mail",
      titel: "Mail niet aangekomen",
      blokken: [
        {
          soort: "tekst",
          tekst:
            "Soms komt de mail met een aanvraag niet aan. De aanvraag is dan wel bewaard. Je ziet het op Start en bij de aanvraag staat ‘Mail niet aangekomen’.",
        },
        {
          soort: "stappen",
          stappen: [
            "Open de aanvraag en bekijk de gegevens en bijlagen.",
            "Neem contact op met de klant en leg dat vast met Klant gecontacteerd.",
            "Klik op ‘Mail als afgehandeld markeren’. Dan stopt ook de waarschuwing op de server.",
          ],
        },
        {
          soort: "tekst",
          tekst:
            "Meldt de pagina dat het op de server niet helemaal lukte? Klik dan nog een keer. Dat kan geen kwaad.",
        },
      ],
    },
    {
      id: "cijfers",
      titel: "Cijfers en CSV",
      blokken: [
        {
          soort: "tekst",
          tekst: `Onder Cijfers zie je de aanvragen per maand tegenover het doel van ${doelPerMaand.min} tot ${doelPerMaand.max} per maand, per dienst, de status en conversie, de reactietijd en de klikken op WhatsApp en telefoon. Kies een periode en klik op Toon periode.`,
        },
        {
          soort: "lijst",
          punten: [
            "Spam telt niet mee.",
            "Bij de reactietijd tellen feestdagen als werkdag, en alleen contact dat je met Klant gecontacteerd hebt vastgelegd.",
            "Download als CSV geeft één regel per aanvraag, zonder naam en contactgegevens. Excel opent het bestand met een dubbelklik in kolommen. Behandel het toch als vertrouwelijk.",
          ],
        },
      ],
      link: { tekst: "Naar de cijfers", href: beheerPaden.cijfers },
    },
    {
      id: "beheerders",
      titel: "Beheerders uitnodigen",
      alleenEigenaar: true,
      blokken: [
        {
          soort: "stappen",
          stappen: [
            "Ga op Start naar Beheerders.",
            "Vul naam en e-mailadres in, kies de rol en klik op Uitnodiging versturen.",
            "De nieuwe beheerder krijgt een mail met een link. Die werkt één keer en een uur lang. Daarmee kiest hij een wachtwoord en koppelt hij een code-app. Verlopen? Nodig hem dan opnieuw uit.",
          ],
        },
        {
          soort: "lijst",
          punten: [
            "Een eigenaar beheert ook de beheerders en kan aanvragen verwijderen op verzoek van de klant. Een medewerker kan verder alles met aanvragen en cijfers.",
            "Stopt iemand? Deactiveer hem bij Beheerders. Er blijft altijd minstens één actieve eigenaar.",
          ],
        },
      ],
      link: { tekst: "Naar de beheerders", href: beheerPaden.beheerders },
    },
    {
      id: "verwijderen",
      titel: "Verwijderen op verzoek van de klant",
      alleenEigenaar: true,
      blokken: [
        {
          soort: "tekst",
          tekst: `Vraagt een klant om zijn gegevens te verwijderen? Zoek eerst al zijn aanvragen: typ zijn volledige e-mailadres in het zoekveld en kies onder Spam ‘${spamNamen.alle}’.`,
        },
        {
          soort: "stappen",
          stappen: [
            "Open de aanvraag en klik onderaan op ‘Aanvraag verwijderen…’.",
            "Lees wat er verdwijnt, vink de bevestiging aan en klik op Definitief verwijderen.",
            "Doe dit voor elke aanvraag van de klant.",
            "Verwijder de mail met de aanvraag ook zelf uit je mailbox.",
          ],
        },
        {
          soort: "tekst",
          tekst:
            "Dit is niet terug te draaien. De maandtotalen blijven kloppen. Na 12 maanden worden aanvragen vanzelf verwijderd; daarvoor hoef je niets te doen.",
        },
      ],
    },
    {
      id: "storing",
      titel: "Als de site een storing meldt",
      blokken: [
        {
          soort: "tekst",
          tekst:
            "Een monitor houdt de site in de gaten en stuurt een melding als er iets mis is. Wat je dan doet:",
        },
        {
          soort: "lijst",
          punten: [
            "De melding gaat over de aanvragen (/api/health/aanvragen): kijk op Start of er aanvragen zijn waarvan de mail niet aankwam, en handel ze af (zie ‘Mail niet aangekomen’). Blijft de melding daarna staan, geef het dan door aan de ontwikkelaar. De reden staat in het log van de server.",
            "De site is helemaal onbereikbaar: geef het meteen door aan de ontwikkelaar. Aanvragen die al binnen zijn, blijven bewaard.",
            "Toont het beheer dat iets niet kon worden opgehaald? Laad de pagina opnieuw. Blijft het, dan is de database van het beheer even niet bereikbaar. Nieuwe aanvragen worden dan toch bewaard en gemaild, en komen later vanzelf in het beheer.",
            "Klanten kunnen je ondertussen altijd bereiken via WhatsApp en telefoon. Die staan op elke pagina van de site.",
          ],
        },
      ],
    },
  ],
} as const satisfies {
  titel: string;
  intro: string;
  onderdelen: readonly HulpOnderdeel[];
};
