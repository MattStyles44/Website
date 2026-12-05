/**
 * Een import en een verwijdering van dezelfde aanvraag tegelijk: ze nemen
 * hetzelfde slot (aanvraag_slot) en gebeuren dus na elkaar. Een import mag
 * een verwijdering die nog niet is vastgelegd niet inhalen, en een
 * verwijdering wacht op een lopende import. Dit kan alleen met twee
 * verbindingen en vastgelegde gegevens; die worden na afloop verwijderd (de
 * logregel aanvraag_verwijderd blijft: het logboek is alleen aan te vullen).
 */
import { randomBytes } from "node:crypto";

import type { Client } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

import { aanvraagRij, verbind } from "./hulp";

const ids = [1, 2].map(() => `gelijktijdig-${randomBytes(6).toString("hex")}`);

let a: Client;
let b: Client;
let pidB: number | undefined;

beforeAll(async () => {
  a = await verbind();
  b = await verbind();
  const { rows } = await b.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  pidB = rows[0]?.pid;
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
  } finally {
    await a.end();
    await b.end();
  }
});

/** De rij voor importeer_aanvraag, met een ontvangst van gisteren. */
function rij(id: string) {
  const basis = aanvraagRij(id);
  const ontvangen = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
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

/** Wacht tot verbinding B op een slot wacht. */
async function wachtTotBWacht(): Promise<boolean> {
  const pid = pidB;
  for (let poging = 0; poging < 100; poging += 1) {
    const stand = await a.query<{ wacht: boolean }>(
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
