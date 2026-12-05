/**
 * Hulp voor de databasetests: een verbinding, vaste testgegevens en `als`,
 * dat een stuk SQL uitvoert als een bepaalde rol en gebruiker, zoals
 * Supabase dat doet (SET ROLE plus de JWT-claims). Alles binnen `als` wordt
 * na afloop teruggedraaid.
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
} as const;

export const aanvraagId = "test-aanvraag-0001";
export const tweedeAanvraagId = "test-aanvraag-0002";

export async function verbind(): Promise<Client> {
  const client = new Client({ connectionString: inject("databaseUrl") });
  await client.connect();
  return client;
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
    dienst: "gevelletters",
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
     values ($1, $2, 'gevelreclame', 'gevelletters', 'Test Persoon',
        'Testbedrijf', 'test@example.com', '0500000000', 'Groningen',
        'Testaanvraag', $3, $4)
     on conflict (id) do nothing`,
    [rij.id, rij.ontvangen, rij.details, rij.record],
  );
}

/** Zet de vaste testgegevens neer (als superuser, buiten RLS om). */
export async function zetTestgegevensKlaar(client: Client): Promise<void> {
  for (const [naam, id] of Object.entries(gebruikers)) {
    await client.query(
      `insert into auth.users (id, email) values ($1, $2)
       on conflict (id) do nothing`,
      [id, `${naam}@example.com`],
    );
  }
  await client.query(
    `insert into public.beheerders (user_id, naam, rol, actief) values
       ($1, 'Eigenaar', 'eigenaar', true),
       ($2, 'Medewerker', 'medewerker', true),
       ($3, 'Oud-medewerker', 'medewerker', false)
     on conflict (user_id) do nothing`,
    [gebruikers.eigenaar, gebruikers.medewerker, gebruikers.inactief],
  );
  await voegAanvraagToe(client, aanvraagId);
  await client.query(
    `insert into public.bijlagen (aanvraag_id, naam, type, bytes, opslagpad)
     values ($1, 'foto.jpg', 'image/jpeg', 1234, $2)
     on conflict (opslagpad) do nothing`,
    [aanvraagId, `${aanvraagId}/bijlage-1.jpg`],
  );
  await client.query(
    `insert into public.notities (aanvraag_id, auteur, tekst)
     select $1, $2, 'Eerste notitie'
     where not exists (select 1 from public.notities)`,
    [aanvraagId, gebruikers.eigenaar],
  );
  await client.query(
    `insert into storage.buckets (id, name, public) values ('anders', 'anders', false)
     on conflict (id) do nothing`,
  );
  await client.query(
    `insert into storage.objects (bucket_id, name) values
       ('bijlagen', $1), ('anders', 'iets-anders.txt')
     on conflict (bucket_id, name) do nothing`,
    [`${aanvraagId}/bijlage-1.jpg`],
  );
}

/**
 * Voert `werk` uit als `rol`, ingelogd als `gebruiker` (of anoniem), in een
 * transactie die altijd wordt teruggedraaid.
 */
export async function als<T>(
  client: Client,
  rol: Rol,
  gebruiker: string | undefined,
  werk: () => Promise<T>,
): Promise<T> {
  await client.query("begin");
  try {
    await client.query(`set local role ${rol}`);
    const claims = gebruiker ? { sub: gebruiker, role: rol } : { role: rol };
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify(claims),
    ]);
    return await werk();
  } finally {
    await client.query("rollback");
  }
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
