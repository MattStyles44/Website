/**
 * Hulp voor de databasetests: een verbinding, vaste testgegevens en `als`,
 * dat een stuk SQL uitvoert als een bepaalde rol en gebruiker, zoals
 * Supabase dat doet (SET ROLE plus de JWT-claims).
 *
 * Een testbestand draait in één transactie (`openTestbestand`) die aan het
 * eind wordt teruggedraaid; `als` werkt daarbinnen met een savepoint. Zo
 * blijft er niets achter, ook niet in een echte Supabase-database.
 */
import { Client } from "pg";
import { inject } from "vitest";

export type Rol = "anon" | "authenticated" | "service_role";

/** Vaste gebruikers in auth.users. */
export const gebruikers = {
  eigenaar: "00000000-0000-4000-8000-000000000001",
  medewerker: "00000000-0000-4000-8000-000000000002",
  inactief: "00000000-0000-4000-8000-000000000003",
  buitenstaander: "00000000-0000-4000-8000-000000000004",
  inactieveEigenaar: "00000000-0000-4000-8000-000000000005",
} as const;

export const aanvraagId = "test-aanvraag-0001";
export const tweedeAanvraagId = "test-aanvraag-0002";

export async function verbind(): Promise<Client> {
  const client = new Client({ connectionString: inject("databaseUrl") });
  await client.connect();
  return client;
}

/** Een verbinding in een open transactie, met de vaste testgegevens. */
export async function openTestbestand(): Promise<Client> {
  const client = await verbind();
  await client.query("begin");
  await zetTestgegevensKlaar(client);
  return client;
}

/** Draait alles van het testbestand terug en sluit de verbinding. */
export async function sluitTestbestand(
  client: Client | undefined,
): Promise<void> {
  // Mislukte openTestbestand, dan is er niets te sluiten.
  if (client === undefined) return;
  try {
    await client.query("rollback");
  } finally {
    await client.end();
  }
}

/** Een rij voor public.aanvragen, met een passend AanvraagRecord. */
export function aanvraagRij(id: string) {
  const ontvangen = "2026-03-15T10:00:00.000Z";
  const aanvraag = {
    naam: "Test Persoon",
    bedrijfsnaam: "Testbedrijf",
    email: "test@example.com",
    telefoon: "0500000000",
    plaats: "Groningen",
    toelichting: "Testaanvraag",
    categorie: "gevelreclame",
    dienst: "3d-freesletters",
    details: { breedte: 300 },
  };
  return {
    id,
    ontvangen,
    record: JSON.stringify({
      versie: 1,
      id,
      ontvangen,
      groteKlus: false,
      aanvraag,
      bijlagen: [],
    }),
    details: JSON.stringify(aanvraag.details),
  };
}

export async function voegAanvraagToe(
  client: Client,
  id: string,
): Promise<void> {
  const rij = aanvraagRij(id);
  await client.query(
    `insert into public.aanvragen
       (id, ontvangen, categorie, dienst, naam, bedrijf, email, telefoon,
        plaats, toelichting, details, record)
     values ($1, $2, 'gevelreclame', '3d-freesletters', 'Test Persoon',
        'Testbedrijf', 'test@example.com', '0500000000', 'Groningen',
        'Testaanvraag', $3, $4)`,
    [rij.id, rij.ontvangen, rij.details, rij.record],
  );
}

/** Zet de vaste testgegevens neer (als superuser, buiten RLS om). */
export async function zetTestgegevensKlaar(client: Client): Promise<void> {
  for (const [naam, id] of Object.entries(gebruikers)) {
    await client.query(`insert into auth.users (id, email) values ($1, $2)`, [
      id,
      `${naam}@example.com`,
    ]);
  }
  await client.query(
    `insert into public.beheerders (user_id, naam, rol, actief) values
       ($1, 'Eigenaar', 'eigenaar', true),
       ($2, 'Medewerker', 'medewerker', true),
       ($3, 'Oud-medewerker', 'medewerker', false),
       ($4, 'Oud-eigenaar', 'eigenaar', false)`,
    [
      gebruikers.eigenaar,
      gebruikers.medewerker,
      gebruikers.inactief,
      gebruikers.inactieveEigenaar,
    ],
  );
  // Een logregel, zodat "ziet niets in het logboek" echt iets bewijst.
  await client.query(
    `insert into public.logboek (actie, aanvraag_id) values ('test_regel', $1)`,
    [aanvraagId],
  );
  await voegAanvraagToe(client, aanvraagId);
  await client.query(
    `insert into public.bijlagen (aanvraag_id, naam, type, bytes, opslagpad)
     values ($1, 'foto.jpg', 'image/jpeg', 1234, $2)`,
    [aanvraagId, `${aanvraagId}/bijlage-1.jpg`],
  );
  await client.query(
    `insert into public.notities (aanvraag_id, auteur, tekst)
     values ($1, $2, 'Eerste notitie')`,
    [aanvraagId, gebruikers.eigenaar],
  );
  await client.query(
    `insert into storage.buckets (id, name, public) values ('anders', 'anders', false)`,
  );
  await client.query(
    `insert into storage.objects (bucket_id, name) values
       ('bijlagen', $1), ('anders', 'iets-anders.txt')`,
    [`${aanvraagId}/bijlage-1.jpg`],
  );
}

/** De claims van een ingelogde gebruiker, zoals Supabase ze in de JWT zet. */
export function jwtClaims(
  gebruiker: string,
  rol: Rol,
  {
    aal = "aal2",
    ingelogdSecondenGeleden = 60,
  }: { aal?: "aal1" | "aal2"; ingelogdSecondenGeleden?: number } = {},
): Record<string, unknown> {
  const ingelogd = Math.floor(Date.now() / 1000) - ingelogdSecondenGeleden;
  const amr: { method: string; timestamp: number }[] = [
    { method: "password", timestamp: ingelogd },
  ];
  if (aal === "aal2") amr.push({ method: "totp", timestamp: ingelogd + 10 });
  return { sub: gebruiker, role: rol, aal, amr };
}

/**
 * Voert `werk` uit als `rol`, ingelogd als `gebruiker` (of anoniem), binnen
 * een savepoint dat altijd wordt teruggedraaid. `aal` is het niveau van de
 * login: aal2 is met MFA (standaard), aal1 alleen met wachtwoord.
 * `ingelogdSecondenGeleden` bepaalt de tijdstempels in amr (standaard een
 * minuut geleden).
 */
export async function als<T>(
  client: Client,
  rol: Rol,
  gebruiker: string | undefined,
  werk: () => Promise<T>,
  opties: { aal?: "aal1" | "aal2"; ingelogdSecondenGeleden?: number } = {},
): Promise<T> {
  await client.query("savepoint als");
  try {
    await client.query(`set local role ${rol}`);
    const claims = gebruiker
      ? jwtClaims(gebruiker, rol, opties)
      : { role: rol };
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify(claims),
    ]);
    return await werk();
  } finally {
    // Zet ook de rol en de claims terug (SET LOCAL valt onder het savepoint).
    await client.query("rollback to savepoint als");
    await client.query("release savepoint als");
  }
}

/** Voert `werk` uit als de testverbinding zelf, binnen een savepoint. */
export async function terug<T>(
  client: Client,
  werk: () => Promise<T>,
): Promise<T> {
  await client.query("savepoint terug");
  try {
    return await werk();
  } finally {
    await client.query("rollback to savepoint terug");
    await client.query("release savepoint terug");
  }
}

/** Of een rij (nog) bestaat, gezien door de testverbinding zelf. */
export async function bestaat(
  client: Client,
  sql: string,
  waarden: unknown[] = [],
): Promise<boolean> {
  return (await aantal(client, sql, waarden)) > 0;
}

/** Het aantal rijen van een query. */
export async function aantal(
  client: Client,
  sql: string,
  waarden: unknown[] = [],
): Promise<number> {
  const uitkomst = await client.query(sql, waarden);
  return uitkomst.rowCount ?? 0;
}
