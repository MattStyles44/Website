/**
 * Twee eigenaren die tegelijk degraderen: de controle "minstens één actieve
 * eigenaar" moet ze na elkaar afhandelen, zodat er niet ineens geen eigenaar
 * meer is. Dit kan alleen met twee verbindingen en vastgelegde gegevens;
 * die worden na afloop weer verwijderd.
 */
import type { Client } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

import { verbind } from "./hulp";

const eersteEigenaar = "00000000-0000-4000-8000-0000000000e1";
const tweedeEigenaar = "00000000-0000-4000-8000-0000000000e2";

let a: Client;
let b: Client;

beforeAll(async () => {
  a = await verbind();
  b = await verbind();
  await a.query("begin");
  await a.query(
    `insert into auth.users (id, email) values
       ($1, 'eerste-eigenaar@example.com'), ($2, 'tweede-eigenaar@example.com')`,
    [eersteEigenaar, tweedeEigenaar],
  );
  await a.query(
    `insert into public.beheerders (user_id, naam, rol) values
       ($1, 'Eerste', 'eigenaar'), ($2, 'Tweede', 'eigenaar')`,
    [eersteEigenaar, tweedeEigenaar],
  );
  await a.query("commit");
});

afterAll(async () => {
  try {
    await a.query("rollback");
    await b.query("rollback");
    // Opruimen: zonder de controle op de laatste eigenaar, die dit anders
    // terecht weigert. Alleen de eigenaar van de tabel kan dat.
    await a.query("begin");
    await a.query(
      "alter table public.beheerders disable trigger beheerders_laatste_eigenaar",
    );
    await a.query("delete from auth.users where id in ($1, $2)", [
      eersteEigenaar,
      tweedeEigenaar,
    ]);
    await a.query(
      "alter table public.beheerders enable trigger beheerders_laatste_eigenaar",
    );
    await a.query("commit");
  } finally {
    await a.end();
    await b.end();
  }
});

it("handelt twee gelijktijdige degradaties na elkaar af", async () => {
  const { rows } = await b.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  const pidB = rows[0]?.pid;

  await a.query("begin");
  await a.query(
    "update public.beheerders set rol = 'medewerker' where user_id = $1",
    [eersteEigenaar],
  );

  await b.query("begin");
  const tweede = b
    .query(
      "update public.beheerders set rol = 'medewerker' where user_id = $1",
      [tweedeEigenaar],
    )
    .then(
      () => "gelukt",
      (fout: unknown) => String(fout),
    );

  // B moet wachten op het slot van A, en niet zelf al door de controle komen.
  let wacht = false;
  for (let poging = 0; poging < 100 && !wacht; poging += 1) {
    const stand = await a.query<{ wacht: boolean }>(
      `select wait_event_type = 'Lock' as wacht
       from pg_stat_activity where pid = $1`,
      [pidB],
    );
    wacht = stand.rows[0]?.wacht === true;
    if (!wacht) await new Promise((klaar) => setTimeout(klaar, 100));
  }
  expect(wacht).toBe(true);

  await a.query("commit");
  expect(await tweede).toMatch(/minstens één actieve eigenaar/);
  await b.query("rollback");

  const eigenaren = await a.query<{ user_id: string }>(
    `select user_id from public.beheerders
     where rol = 'eigenaar' and actief and user_id in ($1, $2)`,
    [eersteEigenaar, tweedeEigenaar],
  );
  expect(eigenaren.rows).toEqual([{ user_id: tweedeEigenaar }]);
});
