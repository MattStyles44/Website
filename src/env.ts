import { z } from "zod";

/**
 * Schema for every environment variable the app reads.
 * Keep this in sync with `.env.example`.
 */
export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    APP_NAME: z.string().trim().min(1).default("SignUp Reclame"),
    APP_URL: z.url().default("http://localhost:3000"),
    // Zet Vercel zelf ("1"). Vercel is alleen voor previews: een build daar is
    // nooit de productiesite, ook niet met de productie-URL als APP_URL.
    VERCEL: z.string().optional(),
    // Sanity (fase 4). Zonder project-ID toont de site de vaste teksten uit de code.
    SANITY_PROJECT_ID: z
      .string()
      .regex(/^[a-z0-9]+$/, "Alleen kleine letters en cijfers.")
      .optional(),
    SANITY_DATASET: z
      .string()
      .regex(/^[a-z0-9_-]+$/, "Alleen kleine letters, cijfers, - en _.")
      .default("production"),
    // Geheim waarmee Sanity de webhook naar /api/revalidate ondertekent.
    SANITY_WEBHOOK_SECRET: z.string().min(16).optional(),
    // Mail via Resend. Zonder deze twee waarden logt de site de mails alleen.
    RESEND_API_KEY: z
      .string()
      .trim()
      .regex(
        /^re_[A-Za-z0-9_]+$/,
        "Begint met re_, gevolgd door letters, cijfers of _.",
      )
      .optional(),
    MAIL_FROM: z
      .string()
      .trim()
      .refine(
        isAfzender,
        "Vul een e-mailadres in, of een naam met adres: Naam <adres@domein.nl>.",
      )
      .optional(),
    // Map op de server waarin elke offerteaanvraag wordt bewaard (absoluut pad,
    // buiten de app, met backup). Verplicht op de productiesite.
    // De header met het IP van de bezoeker die de eigen reverse proxy zet en
    // overschrijft (bijv. x-real-ip). Verplicht op de productiesite; zonder
    // telt alleen de limiet per e-mailadres.
    IP_HEADER: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]+$/, "Alleen de naam van een header, bijv. x-real-ip.")
      .optional(),
    DATA_DIR: z
      .string()
      .trim()
      .refine((map) => map.startsWith("/"), "Gebruik een absoluut pad.")
      .optional(),
    // Supabase (beheeromgeving). Met SUPABASE_URL en SUPABASE_SECRET_KEY (en
    // DATA_DIR) zet de server elke aanvraag ook in Supabase; zie
    // src/lib/offerte/kies-opslag.ts. Adres van het project: https://<ref>.supabase.co (lokaal ook
    // http://127.0.0.1:54321 van `supabase start`).
    SUPABASE_URL: z
      .string()
      .trim()
      .refine(
        isSupabaseUrl,
        "Gebruik het adres van het project, bijv. https://abcd.supabase.co.",
      )
      .transform((adres) => new URL(adres).origin)
      .optional(),
    // Openbare sleutel (sb_publishable_…, of de oude anon-JWT): mag naar de browser.
    SUPABASE_PUBLISHABLE_KEY: z
      .string()
      .trim()
      .refine(
        (sleutel) => isSupabaseSleutel(sleutel, "publishable"),
        "Gebruik de publishable key (sb_publishable_…) of de oude anon-key.",
      )
      .optional(),
    // Geheime sleutel (sb_secret_…, of de oude service_role-JWT): omzeilt alle
    // toegangsregels. Alleen op de server, nooit in de browser of in git.
    SUPABASE_SECRET_KEY: z
      .string()
      .trim()
      .refine(
        (sleutel) => isSupabaseSleutel(sleutel, "secret"),
        "Gebruik de secret key (sb_secret_…) of de oude service_role-key.",
      )
      .optional(),
  })
  .superRefine((waarden, ctx) => {
    const heeftSleutel =
      waarden.SUPABASE_PUBLISHABLE_KEY !== undefined ||
      waarden.SUPABASE_SECRET_KEY !== undefined;
    if (heeftSleutel && waarden.SUPABASE_URL === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["SUPABASE_URL"],
        message: "Vul SUPABASE_URL in als er een Supabase-sleutel is ingevuld.",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

/**
 * Validates a set of raw environment variables and returns a typed object.
 * Throws a readable error listing every invalid variable.
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse({
    NODE_ENV: source.NODE_ENV,
    APP_NAME: emptyToUndefined(source.APP_NAME),
    APP_URL: emptyToUndefined(source.APP_URL),
    VERCEL: emptyToUndefined(source.VERCEL),
    SANITY_PROJECT_ID: emptyToUndefined(source.SANITY_PROJECT_ID),
    SANITY_DATASET: emptyToUndefined(source.SANITY_DATASET),
    SANITY_WEBHOOK_SECRET: emptyToUndefined(source.SANITY_WEBHOOK_SECRET),
    RESEND_API_KEY: emptyToUndefined(source.RESEND_API_KEY),
    MAIL_FROM: emptyToUndefined(source.MAIL_FROM),
    DATA_DIR: emptyToUndefined(source.DATA_DIR),
    IP_HEADER: emptyToUndefined(source.IP_HEADER),
    SUPABASE_URL: emptyToUndefined(source.SUPABASE_URL),
    SUPABASE_PUBLISHABLE_KEY: emptyToUndefined(source.SUPABASE_PUBLISHABLE_KEY),
    SUPABASE_SECRET_KEY: emptyToUndefined(source.SUPABASE_SECRET_KEY),
  });

  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment variables:\n${issues}`);
  }

  return result.data;
}

function emptyToUndefined(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === "" ? undefined : value;
}

/** Een afzender: `adres@domein.tld` of `Naam <adres@domein.tld>`. */
function isAfzender(waarde: string): boolean {
  const metNaam = /^([^<>]*[^\s<>])\s*<([^<>]+)>$/.exec(waarde);
  if (metNaam && /\p{Cc}/u.test(metNaam[1] ?? "")) return false;
  const adres = metNaam ? metNaam[2] : waarde;
  return z.email().safeParse(adres).success;
}

/**
 * Het adres van een Supabase-project: https, zonder pad of query. Alleen voor
 * een lokaal project (`supabase start`) mag het http op localhost zijn.
 */
function isSupabaseUrl(waarde: string): boolean {
  let adres: URL;
  try {
    adres = new URL(waarde);
  } catch {
    return false;
  }
  const lokaal = ["localhost", "127.0.0.1"].includes(adres.hostname);
  const protocolOk =
    adres.protocol === "https:" || (lokaal && adres.protocol === "http:");
  return (
    protocolOk &&
    adres.username === "" &&
    adres.password === "" &&
    adres.pathname === "/" &&
    adres.search === "" &&
    adres.hash === ""
  );
}

/**
 * Een API-sleutel van Supabase van de gevraagde soort. Supabase geeft nu
 * sleutels als `sb_publishable_…` en `sb_secret_…`; oudere projecten hebben
 * nog JWT's (anon en service_role). Bij een JWT telt de rol erin, zodat een
 * geheime sleutel nooit als openbare sleutel wordt aangezien.
 */
export function isSupabaseSleutel(
  sleutel: string,
  soort: "publishable" | "secret",
): boolean {
  if (/^sb_(publishable|secret)_/.test(sleutel)) {
    return new RegExp(`^sb_${soort}_[A-Za-z0-9_-]{16,}$`).test(sleutel);
  }
  return (
    jwtRol(sleutel) === (soort === "publishable" ? "anon" : "service_role")
  );
}

/** De rol (`role`) uit een JWT, zonder de handtekening te controleren. */
function jwtRol(token: string): string | undefined {
  const delen = token.split(".");
  if (
    delen.length !== 3 ||
    !delen.every((deel) => /^[A-Za-z0-9_-]+$/.test(deel))
  ) {
    return undefined;
  }
  try {
    // atob in plaats van Buffer: werkt ook in de edge-runtime.
    const base64 = (delen[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    const inhoud: unknown = JSON.parse(atob(base64));
    const rol = z.object({ role: z.string() }).safeParse(inhoud);
    return rol.success ? rol.data.role : undefined;
  } catch {
    return undefined;
  }
}

/** De enige URL waarop de site als productie geldt (canonical, sitemap, indexering). */
export const PRODUCTIE_URL = "https://www.sign-up.nl";

/**
 * Of dit de echte productiesite is: een productiebuild met `APP_URL` op het
 * eigen domein, op de eigen server. Previews (ook alles op Vercel, waar
 * APP_URL voor de canonical naar www kan wijzen), testservers en ontwikkeling
 * vallen hierbuiten.
 */
export function isProductie(
  instellingen: Pick<Env, "NODE_ENV" | "APP_URL"> &
    Partial<Pick<Env, "VERCEL">>,
): boolean {
  return (
    instellingen.NODE_ENV === "production" &&
    instellingen.VERCEL === undefined &&
    new URL(instellingen.APP_URL).origin === PRODUCTIE_URL
  );
}

/**
 * De variabelen die op de productiesite niet mogen ontbreken: mail en opslag
 * van het formulier, het IP van de reverse proxy, en Supabase voor het beheer
 * (inloggen, de kopie van elke aanvraag, beheerders uitnodigen).
 *
 * Bewust niet verplicht: SANITY_*. Zonder project-ID toont de site de vaste
 * teksten uit de code, en zonder webhookgeheim ververst de inhoud toch binnen
 * enkele uren (cacheLife "hours" in src/lib/cms). Een werkende site, geen
 * kapotte; de checklist voor de livegang noemt ze wel (README).
 */
export function ontbrekendVoorProductie(instellingen: Env): string[] {
  const verplicht = {
    RESEND_API_KEY: instellingen.RESEND_API_KEY,
    MAIL_FROM: instellingen.MAIL_FROM,
    DATA_DIR: instellingen.DATA_DIR,
    IP_HEADER: instellingen.IP_HEADER,
    SUPABASE_URL: instellingen.SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: instellingen.SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: instellingen.SUPABASE_SECRET_KEY,
  };
  return Object.entries(verplicht)
    .filter(([, waarde]) => waarde === undefined)
    .map(([naam]) => naam);
}

/**
 * Wat er op de productiesite ontbreekt, als melding; `undefined` als alles er
 * is of als dit niet de productiesite is.
 */
export function productieProbleem(instellingen: Env): string | undefined {
  if (!isProductie(instellingen)) return undefined;
  const ontbrekend = ontbrekendVoorProductie(instellingen);
  return ontbrekend.length === 0
    ? undefined
    : `Productie (${PRODUCTIE_URL}): deze variabelen ontbreken: ${ontbrekend.join(", ")}.`;
}

/**
 * Controle tijdens `next build` (next.config.ts): een productiebuild zonder
 * de verplichte variabelen mislukt. Zo komt hij nooit online en blijft de
 * vorige versie draaien. Bij het starten zelf stopt de server niet: dan zou
 * de hele site offline gaan, terwijl alleen het formulier geraakt wordt
 * (dat verwijst dan naar WhatsApp en telefoon). Zie `src/instrumentation.ts`.
 *
 * Canonical, sitemap, robots en noindex worden bij de build vastgelegd:
 * bouw dus per omgeving, met de `APP_URL` van die omgeving.
 */
export function controleerBuild(instellingen: Env, fase: string): void {
  if (fase !== "phase-production-build") return;
  const probleem = productieProbleem(instellingen);
  if (probleem !== undefined) {
    throw new Error(`Build geweigerd. ${probleem}`);
  }
}

/**
 * Een afwijking tussen de APP_URL van de build en die bij het starten, als
 * melding. Canonical, sitemap, robots en noindex liggen vast bij de build;
 * een andere APP_URL bij het starten verandert daar niets aan.
 */
export function appUrlAfwijking(
  bijBuild: string,
  bijStart: string | undefined,
): string | undefined {
  if (bijStart === undefined || bijStart.trim() === "") return undefined;
  let start: string;
  try {
    start = new URL(bijStart).origin;
  } catch {
    return `APP_URL bij het starten (${bijStart}) is geen geldige URL; de site gebruikt ${bijBuild} van de build.`;
  }
  return start === new URL(bijBuild).origin
    ? undefined
    : `APP_URL bij het starten (${start}) wijkt af van de build (${new URL(bijBuild).origin}). Canonical, sitemap en indexering volgen de build: bouw opnieuw met de juiste APP_URL.`;
}

/**
 * APP_URL zoals bij de build vastgelegd: next.config.ts zet hem in `env`, en
 * Next.js vult `process.env.APP_URL` bij de build in de code in. Zo gebruikt
 * de hele site één waarde, ook als APP_URL bij het starten anders is.
 * (In next.config.ts zelf en in tests is dit gewoon de huidige waarde.)
 */
const appUrlVanBuild = process.env.APP_URL;

/**
 * Een variabele zoals die bij het starten is. Via een variabele sleutel, want
 * `process.env.APP_URL` vult de bundler bij de build in.
 */
function bijStart(naam: string): string | undefined {
  return process.env[naam];
}

/** APP_URL bij het starten, om afwijkingen van de build te melden. */
export function appUrlBijStart(): string | undefined {
  return bijStart("APP_URL");
}

/**
 * Of dit proces `next build` is (Next.js zet dan NEXT_PHASE). Ook tijdens de
 * build kan Next.js instrumentation laden; achtergrondwerk hoort daar niet.
 */
export function isBuildFase(): boolean {
  return bijStart("NEXT_PHASE") === "phase-production-build";
}

/** Validated environment, parsed once at startup. */
export const env: Env = parseEnv({ ...process.env, APP_URL: appUrlVanBuild });
