/**
 * Invoer van de formulieren in /beheer, gecontroleerd met zod. De Server
 * Actions en de route handler controleren alles hier opnieuw; wat de browser
 * stuurt, is nooit te vertrouwen.
 */
import { z } from "zod";

import { contactKanalen } from "@/lib/beheer/contact";
import { aanvraagStatussen } from "@/lib/beheer/filters";
import { aanvraagIdVorm } from "@/lib/beheer/paden";

export const rollen = ["eigenaar", "medewerker"] as const;

export const emailSchema = z
  .string("Vul je e-mailadres in.")
  .trim()
  .toLowerCase()
  .min(1, "Vul je e-mailadres in.")
  .max(254, "Dit e-mailadres is te lang.")
  .pipe(z.email("Vul een geldig e-mailadres in."));

export const inlogSchema = z.object({
  email: emailSchema,
  // Bij het inloggen alleen een grens; de eisen gelden bij het instellen.
  wachtwoord: z
    .string("Vul je wachtwoord in.")
    .min(1, "Vul je wachtwoord in.")
    .max(200, "Dit wachtwoord is te lang."),
});

/** De zes cijfers uit de code-app; spaties (zoals "123 456") mogen. */
export const codeSchema = z
  .string("Vul de code uit je code-app in.")
  .transform((code) => code.replace(/\s/g, ""))
  .pipe(
    z
      .string()
      .regex(
        /^\d{6}$/,
        "De code bestaat uit zes cijfers. Kijk in je code-app.",
      ),
  );

export const minimaleWachtwoordLengte = 12;
/** Supabase (bcrypt) gebruikt niet meer dan 72 bytes van een wachtwoord. */
export const maximaleWachtwoordBytes = 72;

/**
 * Een sterk wachtwoord, zoals in supabase/config.toml (en in Supabase
 * Cloud): minstens 12 tekens, met letters en cijfers, niet meer dan 72 bytes,
 * niet steeds hetzelfde teken en zonder je e-mailadres erin.
 */
export function wachtwoordProblemen(
  wachtwoord: string,
  email: string | undefined,
): string[] {
  const problemen: string[] = [];
  if (wachtwoord.length < minimaleWachtwoordLengte) {
    problemen.push(
      `Gebruik minstens ${minimaleWachtwoordLengte} tekens. Een zin van een paar woorden werkt goed.`,
    );
  }
  if (new TextEncoder().encode(wachtwoord).length > maximaleWachtwoordBytes) {
    problemen.push("Gebruik niet meer dan 72 tekens.");
  }
  if (!/\p{L}/u.test(wachtwoord) || !/\p{N}/u.test(wachtwoord)) {
    problemen.push("Gebruik letters én cijfers.");
  }
  if (new Set(wachtwoord).size < 5) {
    problemen.push("Gebruik meer verschillende tekens.");
  }
  if (wachtwoord.trim() !== wachtwoord) {
    problemen.push("Begin of eindig niet met een spatie.");
  }
  const naam = email?.split("@")[0]?.toLowerCase();
  if (
    naam !== undefined &&
    naam.length >= 4 &&
    wachtwoord.toLowerCase().includes(naam)
  ) {
    problemen.push("Gebruik je e-mailadres niet in je wachtwoord.");
  }
  return problemen;
}

/** Nieuw wachtwoord plus herhaling; `email` om het e-mailadres te weren. */
export function wachtwoordSchema(email: string | undefined) {
  return z
    .object({
      wachtwoord: z.string("Vul een wachtwoord in.").max(500),
      herhaling: z.string("Herhaal je wachtwoord.").max(500),
    })
    .superRefine(({ wachtwoord, herhaling }, ctx) => {
      for (const probleem of wachtwoordProblemen(wachtwoord, email)) {
        ctx.addIssue({
          code: "custom",
          path: ["wachtwoord"],
          message: probleem,
        });
      }
      if (wachtwoord !== herhaling) {
        ctx.addIssue({
          code: "custom",
          path: ["herhaling"],
          message: "De twee wachtwoorden zijn niet gelijk.",
        });
      }
    });
}

export const herstelSchema = z.object({ email: emailSchema });

export const rolSchema = z.enum(rollen, "Kies een rol.");

export const uitnodigSchema = z.object({
  naam: z
    .string("Vul een naam in.")
    .trim()
    .min(1, "Vul een naam in.")
    .max(200, "Gebruik niet meer dan 200 tekens."),
  email: emailSchema,
  rol: rolSchema,
});

const gebruikerSchema = z.uuid("Onbekende beheerder.");

export const rolWijzigSchema = z.object({
  gebruiker: gebruikerSchema,
  rol: rolSchema,
});

export const actiefWijzigSchema = z.object({
  gebruiker: gebruikerSchema,
  actief: z.enum(["ja", "nee"]).transform((waarde) => waarde === "ja"),
});

/** De link uit een uitnodigings- of herstelmail. */
export const bevestigSchema = z.object({
  token_hash: z.string().regex(/^[A-Za-z0-9_-]{16,200}$/),
  type: z.enum(["invite", "recovery"]),
  // Het adres waarvoor de link is (uit de mail). De pagina toont het, en de
  // route handler controleert na verifyOtp dat de sessie bij dit adres hoort.
  email: emailSchema,
});

/**
 * Een code-app die wordt gekoppeld: het id van de factor en de sleutel, zoals
 * Supabase ze gaf. Staat tijdens het koppelen in een httpOnly-cookie
 * (koppelCookie); de server controleert daarna nog dat de factor van deze
 * gebruiker is en nog niet bevestigd.
 */
export const koppelingSchema = z.object({
  factor: z.uuid(),
  geheim: z.string().regex(/^[A-Z2-7]{16,128}=*$/),
});

/** De koppeling uit de cookie (JSON), gecontroleerd; anders `undefined`. */
export function leesKoppeling(
  waarde: string | undefined,
): z.infer<typeof koppelingSchema> | undefined {
  if (waarde === undefined) return undefined;
  try {
    const uitkomst = koppelingSchema.safeParse(JSON.parse(waarde));
    return uitkomst.success ? uitkomst.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * De tekstvelden uit FormData, zonder bestanden. Ontbrekende velden worden
 * `undefined`, zodat zod ze netjes afkeurt.
 */
export function leesVelden<const T extends string>(
  formData: FormData,
  namen: readonly T[],
): Record<T, string | undefined> {
  const velden = {} as Record<T, string | undefined>;
  for (const naam of namen) {
    const waarde = formData.get(naam);
    velden[naam] = typeof waarde === "string" ? waarde : undefined;
  }
  return velden;
}

// Aanvragen (dashboard) -------------------------------------------------------

/** Het nummer van een aanvraag, zoals in de database en op schijf. */
export const aanvraagIdSchema = z
  .string()
  .regex(aanvraagIdVorm, "Onbekende aanvraag.");

/** Een nieuwe status; `huidig` is de status die de pagina toonde. */
export const statusWijzigSchema = z.object({
  aanvraag: aanvraagIdSchema,
  huidig: z.enum(aanvraagStatussen),
  status: z.enum(aanvraagStatussen),
});

/** Spam markeren of vrijgeven; `huidig` is wat de pagina toonde. */
export const verdachtWijzigSchema = z.object({
  aanvraag: aanvraagIdSchema,
  huidig: z.enum(["ja", "nee"]).transform((waarde) => waarde === "ja"),
  verdacht: z.enum(["ja", "nee"]).transform((waarde) => waarde === "ja"),
});

/** Zoveel tekens mag een notitie hebben (zoals de database). */
export const maxNotitieLengte = 10_000;

export const notitieSchema = z.object({
  aanvraag: aanvraagIdSchema,
  tekst: z
    .string("Schrijf een notitie.")
    .trim()
    .min(1, "Schrijf een notitie.")
    .max(maxNotitieLengte, "Een notitie mag hooguit 10.000 tekens hebben."),
});

export const mailAfhandelSchema = z.object({ aanvraag: aanvraagIdSchema });

/** Contact met de klant vastleggen: de aanvraag en het kanaal. */
export const klantContactSchema = z.object({
  aanvraag: aanvraagIdSchema,
  kanaal: z.enum(contactKanalen),
});

/**
 * Verwijderen op verzoek van de klant (AVG): de aanvraag en het vinkje dat
 * de eigenaar weet dat het niet terug te draaien is.
 */
export const avgVerwijderSchema = z.object({
  aanvraag: aanvraagIdSchema,
  bevestig: z.literal("ja"),
});

/** De adresdelen van een download: aanvraag en bijlage (uuid). */
export const downloadSchema = z.object({
  id: aanvraagIdSchema,
  bijlage: z.uuid(),
});
