/**
 * Welke database `npm run test:db` mag gebruiken, en hoe. Zonder database of
 * andere afhankelijkheden, zodat `npm test` dit kan testen
 * (tests/db-doel.test.ts).
 *
 * De databasetests leggen een paar dingen echt vast (gelijktijdig.test.ts:
 * eigenaren, een tijdelijk uitgeschakelde trigger, logregels die niet meer
 * weg kunnen) en nemen sloten op tabellen. Op een echt Supabase-project
 * (productie) mag dat nooit gebeuren. Daarom:
 *
 * - een gehost Supabase-adres (*.supabase.co, *.supabase.com) wordt altijd
 *   geweigerd, nog vóór er verbinding wordt gemaakt;
 * - een database met de schema's auth en storage (Supabase) wordt alleen
 *   gebruikt met de expliciete keuze TEST_SUPABASE_LOKAAL=1 én op een adres
 *   op deze machine (127.0.0.1, localhost, ::1 of een unix-socket), zoals
 *   die van `supabase db start`;
 * - een kale Postgres krijgt een eigen, tijdelijke database.
 */

export type Modus =
  | { modus: "supabase" }
  | { modus: "kaal" }
  | { modus: "geweigerd"; reden: string };

const loopback = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** De host uit een Postgres-URL: de hostnaam, of de socketmap uit ?host=. */
export function hostVan(url: string): string | undefined {
  let adres: URL;
  try {
    adres = new URL(url);
  } catch {
    return undefined;
  }
  const socket = adres.searchParams.get("host");
  if (socket !== null && socket !== "") return socket;
  return adres.hostname.toLowerCase();
}

/** Of het adres op deze machine is: loopback of een unix-socket. */
export function isLokaal(url: string): boolean {
  const host = hostVan(url);
  return host !== undefined && (host.startsWith("/") || loopback.has(host));
}

/** Of het adres van gehost Supabase is (projecten en de pooler). */
export function isGehosteSupabase(url: string): boolean {
  const host = hostVan(url);
  return (
    host !== undefined &&
    !host.startsWith("/") &&
    /(^|\.)supabase\.(co|com)$/.test(host)
  );
}

/**
 * Vóór de verbinding: weigert gehost Supabase en ongeldige adressen.
 * `undefined` betekent: verbinden mag.
 */
export function weigerVooraf(url: string): string | undefined {
  if (hostVan(url) === undefined) {
    return "TEST_DATABASE_URL is geen geldige Postgres-URL.";
  }
  if (isGehosteSupabase(url)) {
    return (
      "TEST_DATABASE_URL wijst naar een gehost Supabase-project. De " +
      "databasetests leggen gegevens vast die niet meer weg kunnen; draai ze " +
      "alleen tegen een lokale database (supabase db start)."
    );
  }
  return undefined;
}

/** Na de verbinding: de modus, gegeven wat de database is. */
export function kiesModus(invoer: {
  url: string;
  heeftSupabaseSchemas: boolean;
  lokaalSupabaseGekozen: boolean;
}): Modus {
  const vooraf = weigerVooraf(invoer.url);
  if (vooraf !== undefined) return { modus: "geweigerd", reden: vooraf };

  if (!invoer.heeftSupabaseSchemas) {
    return invoer.lokaalSupabaseGekozen
      ? {
          modus: "geweigerd",
          reden:
            "TEST_SUPABASE_LOKAAL=1, maar deze database heeft geen schema's auth " +
            "en storage. Start eerst supabase db start, of laat de variabele weg " +
            "voor een kale Postgres.",
        }
      : { modus: "kaal" };
  }

  if (!invoer.lokaalSupabaseGekozen) {
    return {
      modus: "geweigerd",
      reden:
        "Deze database is van Supabase (schema's auth en storage). De tests " +
        "gebruiken die alleen met TEST_SUPABASE_LOKAAL=1, en alleen op deze " +
        "machine (supabase db start). Nooit tegen een echt project draaien.",
    };
  }
  if (!isLokaal(invoer.url)) {
    return {
      modus: "geweigerd",
      reden:
        "Een Supabase-database wordt alleen getest op deze machine (127.0.0.1, " +
        "localhost, ::1 of een unix-socket), niet op een ander adres.",
    };
  }
  return { modus: "supabase" };
}

/**
 * Voor `npm run test:supabase` (tests/supabase/): de API van een lokale
 * Supabase (`supabase start`, http://127.0.0.1:54321). Die tests zetten
 * aanvragen en bestanden neer en laten logregels achter die niet meer weg
 * kunnen. Daarom dezelfde regels: nooit gehost Supabase, alleen met
 * TEST_SUPABASE_LOKAAL=1 en alleen op deze machine (geen unix-socket: dit is
 * een http-adres). `undefined` betekent: gebruiken mag.
 */
export function weigerSupabaseApi(invoer: {
  url: string | undefined;
  sleutel: string | undefined;
  lokaalSupabaseGekozen: boolean;
}): string | undefined {
  if (invoer.url === undefined || invoer.sleutel === undefined) {
    return (
      "Zet TEST_SUPABASE_URL en TEST_SUPABASE_SECRET_KEY (van supabase start; " +
      "zie supabase status)."
    );
  }
  let adres: URL;
  try {
    adres = new URL(invoer.url);
  } catch {
    return "TEST_SUPABASE_URL is geen geldige URL.";
  }
  if (isGehosteSupabase(invoer.url)) {
    return (
      "TEST_SUPABASE_URL wijst naar een gehost Supabase-project. Deze tests " +
      "laten gegevens achter; draai ze alleen tegen supabase start."
    );
  }
  if (!invoer.lokaalSupabaseGekozen) {
    return "Kies expliciet voor een lokale Supabase met TEST_SUPABASE_LOKAAL=1.";
  }
  if (
    !["http:", "https:"].includes(adres.protocol) ||
    !loopback.has(adres.hostname.toLowerCase())
  ) {
    return (
      "Supabase wordt alleen getest op deze machine (127.0.0.1, localhost " +
      "of ::1), niet op een ander adres."
    );
  }
  return undefined;
}
