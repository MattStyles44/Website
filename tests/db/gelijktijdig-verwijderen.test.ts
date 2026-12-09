/**
 * Een import en een verwijdering van dezelfde aanvraag tegelijk: ze nemen
 * hetzelfde slot (aanvraag_slot) en gebeuren dus na elkaar. Een import mag
 * een verwijdering die nog niet is vastgelegd niet inhalen, en een
 * verwijdering wacht op een lopende import, ook een verwijdering op verzoek
 * (AVG) door de eigenaar. Dit kan alleen met twee
 * verbindingen en vastgelegde gegevens; die worden na afloop verwijderd (de
 * logregel aanvraag_verwijderd blijft: het logboek is alleen aan te vullen).
 */
import { randomBytes } from "node:crypto";

import type { Client } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

import { maandVan } from "@/lib/beheer/cijfers";

import { aanvraagRij, jwtClaims, verbind } from "./hulp";

const ids = [1, 2, 3, 4, 5, 6].map(
  () => `gelijktijdig-${randomBytes(6).toString("hex")}`,
);

let a: Client;
let b: Client;
let pidA: number | undefined;
let pidB: number | undefined;

beforeAll(async () => {
  a = await verbind();
  b = await verbind();
  const { rows } = await b.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  pidB = rows[0]?.pid;
  const { rows: rijenA } = await a.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  pidA = rijenA[0]?.pid;
});

afterAll(async () => {
  try {
    await a.query("rollback");
    await b.query("rollback");
    await a.query("delete from public.aanvragen where id = any ($1)", [ids]);
    await a.query(
      "delete from public.verwijderde_aanvragen where id = any ($1)",
      [ids],
    );
    // De bijdragen van de test met cijfer_gegevens (maand 2001-05).
    await a.query(
      "delete from public.verwijderde_bijdragen where maand = '2001-05-01'",
    );
  } finally {
    await a.end();
    await b.end();
  }
});

/** De rij voor importeer_aanvraag, met een ontvangst van een minuut geleden. */
function rij(id: string) {
  const basis = aanvraagRij(id);
  // Net ontvangen (lopende maand): verwijderen mag dan zonder bijdrage.
  const ontvangen = new Date(Date.now() - 60 * 1000).toISOString();
  const record = { ...JSON.parse(basis.record), ontvangen };
  return JSON.stringify({
    id,
    ontvangen,
    verdacht: false,
    mail_mislukt: false,
    grote_klus: false,
    categorie: "gevelreclame",
    naam: "Test Persoon",
    email: "test@example.com",
    telefoon: "0500000000",
    plaats: "Groningen",
    details: {},
    record,
  });
}

/** Wacht tot verbinding B (of de verbinding met `pid`) op een slot wacht. */
async function wachtTotBWacht(
  pid: number | undefined = pidB,
): Promise<boolean> {
  for (let poging = 0; poging < 100; poging += 1) {
    const stand = await (pid === pidA ? b : a).query<{ wacht: boolean }>(
      `select wait_event_type = 'Lock' as wacht
       from pg_stat_activity where pid = $1`,
      [pid],
    );
    if (stand.rows[0]?.wacht === true) return true;
    await new Promise((klaar) => setTimeout(klaar, 100));
  }
  return false;
}

it("laat een import wachten op een lopende verwijdering, en zet dan niets neer", async () => {
  const id = ids[0] ?? "";
  await a.query("begin");
  await a.query("select public.verwijder_aanvraag($1)", [id]);

  const importB = b
    .query<{ uitkomst: string }>(
      "select public.importeer_aanvraag($1::jsonb, '[]'::jsonb) as uitkomst",
      [rij(id)],
    )
    .then((uitkomst) => uitkomst.rows[0]?.uitkomst);
  expect(await wachtTotBWacht()).toBe(true);

  await a.query("commit");
  expect(await importB).toBe("verwijderd");
  const { rows } = await a.query(
    "select id from public.aanvragen where id = $1",
    [id],
  );
  expect(rows).toEqual([]);
});

it("laat een verwijdering wachten op een lopende import, en verwijdert daarna", async () => {
  const id = ids[1] ?? "";
  await a.query("begin");
  await a.query("select public.importeer_aanvraag($1::jsonb, '[]'::jsonb)", [
    rij(id),
  ]);

  const verwijderB = b
    .query<{ was: boolean }>("select public.verwijder_aanvraag($1) as was", [
      id,
    ])
    .then((uitkomst) => uitkomst.rows[0]?.was);
  expect(await wachtTotBWacht()).toBe(true);

  await a.query("commit");
  expect(await verwijderB).toBe(true);
  const { rows } = await a.query(
    `select (select count(*)::int from public.aanvragen where id = $1) as aanvragen,
            (select count(*)::int from public.verwijderde_aanvragen where id = $1) as tombstones`,
    [id],
  );
  expect(rows).toEqual([{ aanvragen: 0, tombstones: 1 }]);
});

it("laat een AVG-verwijdering wachten op een lopende import, en verwijdert daarna met bijdrage", async () => {
  const id = ids[2] ?? "";
  const eigenaar = "00000000-0000-4000-8000-0000000000aa";
  // De eigenaar bestaat alleen in de transactie van B (niet vastgelegd).
  await b.query("begin");
  await b.query("insert into auth.users (id, email) values ($1, $2)", [
    eigenaar,
    "gelijktijdig-eigenaar@example.com",
  ]);
  await b.query(
    "insert into public.beheerders (user_id, naam, rol) values ($1, 'Eigenaar', 'eigenaar')",
    [eigenaar],
  );
  const { rows: voor } = await b.query<{ aantal: number }>(
    "select count(*)::int as aantal from public.verwijderde_bijdragen",
  );

  await a.query("begin");
  await a.query("select public.importeer_aanvraag($1::jsonb, '[]'::jsonb)", [
    rij(id),
  ]);

  await b.query("set local role authenticated");
  await b.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify(jwtClaims(eigenaar, "authenticated")),
  ]);
  const bijdrage = JSON.stringify({
    // De maand van ontvangst in Nederlandse tijd (zoals maand_van).
    maand: `${maandVan(JSON.parse(rij(id)).ontvangen)}-01`,
    categorie: "gevelreclame",
    dienst: null,
    status: "nieuw",
    verdacht: false,
    grote_klus: false,
    reactie: "binnen-termijn",
    reactie_werktijd_minuten: null,
    eerste_reactie: null,
  });
  const verwijderB = b
    .query<{ was: boolean }>(
      "select public.verwijder_aanvraag_avg($1, $2::jsonb) as was",
      [id, bijdrage],
    )
    .then((uitkomst) => uitkomst.rows[0]?.was);
  expect(await wachtTotBWacht()).toBe(true);

  await a.query("commit");
  expect(await verwijderB).toBe(true);
  await b.query("reset role");
  const { rows } = await b.query(
    `select (select count(*)::int from public.aanvragen where id = $1) as aanvragen,
            (select count(*)::int from public.verwijderde_aanvragen where id = $1) as tombstones,
            (select count(*)::int from public.verwijderde_bijdragen) - $2::int as bijdragen,
            (select count(*)::int from public.logboek
              where aanvraag_id = $1 and actie = 'aanvraag_verwijderd_avg'
                and wie = $3) as log`,
    [id, voor[0]?.aantal ?? 0, eigenaar],
  );
  expect(rows).toEqual([{ aanvragen: 0, tombstones: 1, bijdragen: 1, log: 1 }]);
  // Alles van B terug (ook de verwijdering); de import van A ruimt afterAll op.
  await b.query("rollback");
});

it("cijfer_gegevens telt een aanvraag die tegelijk wordt verwijderd precies één keer", async () => {
  const id = ids[3] ?? "";
  // Een aanvraag in mei 2001 (geen maandcijfers), vastgelegd.
  await a.query(
    `insert into public.aanvragen
       (id, ontvangen, categorie, naam, email, telefoon, plaats, record)
     values ($1, '2001-05-10T10:00:00Z', 'gevelreclame', 'T', 't@example.com',
       '0500000000', 'G', jsonb_build_object('versie', 1, 'id', $1::text))`,
    [id],
  );
  const tel = async () => {
    const { rows } = await a.query<{ g: Record<string, unknown[]> }>(
      "select public.cijfer_gegevens('2001-05-01', '2001-05-01', array['klant_gecontacteerd']) as g",
    );
    const g = rows[0]?.g;
    return { aanvragen: g?.aanvragen?.length, bijdragen: g?.bijdragen?.length };
  };
  expect(await tel()).toEqual({ aanvragen: 1, bijdragen: 0 });

  // B verwijdert (met bijdrage), maar legt nog niet vast.
  await b.query("begin");
  await b.query("select public.verwijder_aanvraag($1, $2::jsonb)", [
    id,
    JSON.stringify({
      maand: "2001-05-01",
      categorie: "gevelreclame",
      dienst: null,
      status: "nieuw",
      verdacht: false,
      grote_klus: false,
      reactie: "te-laat-zonder",
      reactie_werktijd_minuten: null,
      eerste_reactie: null,
    }),
  ]);
  // Eén momentopname: de rij nog wel, de bijdrage nog niet.
  expect(await tel()).toEqual({ aanvragen: 1, bijdragen: 0 });
  await b.query("commit");
  // Daarna: de bijdrage wel, de rij niet. Samen altijd één.
  expect(await tel()).toEqual({ aanvragen: 0, bijdragen: 1 });
});

it("weigert een verwijdering als er tijdens het wachten contact is vastgelegd", async () => {
  const id = ids[4] ?? "";
  const ontvangen = JSON.parse(rij(id)).ontvangen as string;
  await a.query("select public.importeer_aanvraag($1::jsonb, '[]'::jsonb)", [
    rij(id),
  ]);
  // B legt contact vast onder het slot (zoals markeer_klant_gecontacteerd).
  await b.query("begin");
  await b.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: "00000000-0000-4000-8000-0000000000bb" }),
  ]);
  await b.query("select public.aanvraag_slot($1)", [id]);
  await b.query(
    `insert into public.logboek (actie, aanvraag_id, details)
     values ('klant_gecontacteerd', $1, '{"kanaal": "telefoon"}')`,
    [id],
  );
  // A verwijdert met de bijdrage zoals de site hem zag: nog geen contact.
  const verwijderA = a
    .query("select public.verwijder_aanvraag($1, $2::jsonb)", [
      id,
      JSON.stringify({
        maand: `${maandVan(ontvangen)}-01`,
        categorie: "gevelreclame",
        dienst: null,
        status: "nieuw",
        verdacht: false,
        grote_klus: false,
        reactie: "binnen-termijn",
        reactie_werktijd_minuten: null,
        eerste_reactie: null,
      }),
    ])
    .then(
      () => "verwijderd",
      (fout: { code?: string }) => fout.code,
    );
  expect(await wachtTotBWacht(pidA)).toBe(true);
  await b.query("commit");
  // check_violation: de site meldt "net gewijzigd".
  expect(await verwijderA).toBe("23514");
  const { rows } = await a.query(
    "select id from public.aanvragen where id = $1",
    [id],
  );
  expect(rows).toHaveLength(1);
});

it("laat markeer_klant_gecontacteerd wachten op het slot van een verwijdering", async () => {
  const id = ids[5] ?? "";
  await a.query("select public.importeer_aanvraag($1::jsonb, '[]'::jsonb)", [
    rij(id),
  ]);
  const medewerker = "00000000-0000-4000-8000-0000000000cc";
  // B houdt het slot vast (zoals een lopende verwijdering).
  await b.query("begin");
  await b.query("select public.aanvraag_slot($1)", [id]);
  // A: een medewerker (alleen in deze transactie) legt contact vast.
  await a.query("begin");
  await a.query("insert into auth.users (id, email) values ($1, $2)", [
    medewerker,
    "gelijktijdig-medewerker@example.com",
  ]);
  await a.query(
    "insert into public.beheerders (user_id, naam, rol) values ($1, 'Medewerker', 'medewerker')",
    [medewerker],
  );
  await a.query("set local role authenticated");
  await a.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify(jwtClaims(medewerker, "authenticated")),
  ]);
  const contactA = a.query(
    "select public.markeer_klant_gecontacteerd($1, 'telefoon')",
    [id],
  );
  expect(await wachtTotBWacht(pidA)).toBe(true);
  await b.query("rollback");
  await contactA;
  await a.query("rollback");
});
