import { z } from "zod";

/**
 * Schema for every environment variable the app reads.
 * Keep this in sync with `.env.example`.
 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  APP_NAME: z.string().trim().min(1).default("SignUp Reclame"),
  APP_URL: z.url().default("http://localhost:3000"),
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
  DATA_DIR: z
    .string()
    .trim()
    .refine((map) => map.startsWith("/"), "Gebruik een absoluut pad.")
    .optional(),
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
    SANITY_PROJECT_ID: emptyToUndefined(source.SANITY_PROJECT_ID),
    SANITY_DATASET: emptyToUndefined(source.SANITY_DATASET),
    SANITY_WEBHOOK_SECRET: emptyToUndefined(source.SANITY_WEBHOOK_SECRET),
    RESEND_API_KEY: emptyToUndefined(source.RESEND_API_KEY),
    MAIL_FROM: emptyToUndefined(source.MAIL_FROM),
    DATA_DIR: emptyToUndefined(source.DATA_DIR),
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

/** De enige URL waarop de site als productie geldt (canonical, sitemap, indexering). */
export const PRODUCTIE_URL = "https://www.sign-up.nl";

/**
 * Of dit de echte productiesite is: een productiebuild met `APP_URL` op het
 * eigen domein. Previews, testservers en ontwikkeling vallen hierbuiten.
 */
export function isProductie(
  instellingen: Pick<Env, "NODE_ENV" | "APP_URL">,
): boolean {
  return (
    instellingen.NODE_ENV === "production" &&
    new URL(instellingen.APP_URL).origin === PRODUCTIE_URL
  );
}

/** De variabelen die op de productiesite niet mogen ontbreken. */
export function ontbrekendVoorProductie(instellingen: Env): string[] {
  const verplicht = {
    RESEND_API_KEY: instellingen.RESEND_API_KEY,
    MAIL_FROM: instellingen.MAIL_FROM,
    DATA_DIR: instellingen.DATA_DIR,
  };
  return Object.entries(verplicht)
    .filter(([, waarde]) => waarde === undefined)
    .map(([naam]) => naam);
}

/**
 * Controle bij het opstarten van de server. Op de productiesite stopt de
 * server met een duidelijke fout als een verplichte variabele ontbreekt,
 * zodat een aanvraag niet pas bij de eerste klant blijkt te mislukken.
 * Tijdens `next build` wordt niets gecontroleerd.
 */
export function controleerOpstart(
  instellingen: Env,
  fase: string | undefined,
): void {
  if (fase === "phase-production-build") return;
  if (!isProductie(instellingen)) return;
  const ontbrekend = ontbrekendVoorProductie(instellingen);
  if (ontbrekend.length > 0) {
    throw new Error(
      `Productie (${PRODUCTIE_URL}) start niet: deze variabelen ontbreken: ${ontbrekend.join(", ")}.`,
    );
  }
}

/** Next.js-fase (`phase-production-build`, `phase-production-server`, ...). */
export const nextFase: string | undefined = process.env.NEXT_PHASE;

/** Validated environment, parsed once at startup. */
export const env: Env = parseEnv(process.env);
