/**
 * Mails van de lokale Supabase lezen uit Mailpit (`supabase start`), voor
 * test:supabase en test:e2e.
 *
 * Let op: de lokale Supabase Auth haalt de eigen mailsjablonen
 * (supabase/templates) pas op na het starten, op de achtergrond. De eerste
 * mails van een vers gestarte stack kunnen daardoor nog het standaardsjabloon
 * van Supabase hebben (zonder link naar /beheer/bevestigen). Daarom wacht
 * `wachtOpSjablonen` vóór de tests tot een proefuitnodiging het eigen
 * sjabloon heeft. (In Supabase Cloud staan de sjablonen vast in het project.)
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

interface Bericht {
  ID: string;
  To: { Address: string }[];
}

/** De berichten aan dit adres, nieuwste eerst. */
async function berichtenAan(mailpit: string, aan: string): Promise<Bericht[]> {
  const antwoord = await fetch(`${mailpit}/api/v1/messages?limit=500`);
  const lijst = (await antwoord.json()) as { messages: Bericht[] };
  const adres = aan.toLowerCase();
  return lijst.messages.filter((m) =>
    m.To.some((ontvanger) => ontvanger.Address.toLowerCase() === adres),
  );
}

async function html(mailpit: string, id: string): Promise<string> {
  const volledig = (await (
    await fetch(`${mailpit}/api/v1/message/${id}`)
  ).json()) as { HTML: string };
  return volledig.HTML;
}

/**
 * De id's van de mails die nu al aan dit adres zijn verstuurd. Geef ze aan
 * `linkUitMail` mee, zodat die alleen op een nieuwere mail wacht.
 */
export async function bekendeMails(
  mailpit: string,
  aan: string,
): Promise<ReadonlySet<string>> {
  return new Set((await berichtenAan(mailpit, aan)).map((m) => m.ID));
}

/** De HTML van de nieuwste mail aan dit adres die niet `bekend` is. */
async function nieuweMail(
  mailpit: string,
  aan: string,
  bekend: ReadonlySet<string>,
): Promise<string | undefined> {
  const nieuw = (await berichtenAan(mailpit, aan)).find(
    (m) => !bekend.has(m.ID),
  );
  return nieuw === undefined ? undefined : html(mailpit, nieuw.ID);
}

function bevestigLink(html: string): URL | undefined {
  const href = /href="([^"]*\/beheer\/bevestigen[^"]*)"/.exec(html)?.[1];
  return href ? new URL(href.replaceAll("&amp;", "&")) : undefined;
}

const wacht = (ms: number) => new Promise((klaar) => setTimeout(klaar, ms));

/**
 * De link naar /beheer/bevestigen uit een mail aan dit adres die nieuwer is
 * dan de mails in `bekend` (zie `bekendeMails`, vóór de actie opgevraagd).
 */
export async function linkUitMail(
  mailpit: string,
  aan: string,
  bekend: ReadonlySet<string>,
): Promise<URL> {
  for (let poging = 0; poging < 60; poging += 1) {
    const inhoud = await nieuweMail(mailpit, aan, bekend);
    const link = inhoud === undefined ? undefined : bevestigLink(inhoud);
    if (link) return link;
    await wacht(250);
  }
  throw new Error(
    `Geen mail met een link naar /beheer/bevestigen voor ${aan}.`,
  );
}

/**
 * Wacht (hooguit een minuut) tot de lokale Supabase Auth de eigen
 * sjablonen gebruikt: stuurt proefuitnodigingen tot er een binnenkomt met de
 * link naar /beheer/bevestigen, en verwijdert de proefaccounts weer.
 */
export async function wachtOpSjablonen(
  service: SupabaseClient,
  mailpit: string,
): Promise<void> {
  const einde = Date.now() + 60_000;
  while (Date.now() < einde) {
    const adres = `sjabloon-${randomUUID()}@voorbeeld.test`;
    const { data, error } = await service.auth.admin.inviteUserByEmail(adres);
    if (error) throw error;
    let gevonden = false;
    for (let poging = 0; poging < 20 && !gevonden; poging += 1) {
      const inhoud = await nieuweMail(mailpit, adres, new Set());
      if (inhoud !== undefined) {
        gevonden = true;
        if (bevestigLink(inhoud)) {
          await service.auth.admin.deleteUser(data.user.id);
          return;
        }
      } else {
        await wacht(250);
      }
    }
    await service.auth.admin.deleteUser(data.user.id);
    await wacht(2000);
  }
  throw new Error(
    "De lokale Supabase gebruikt na een minuut nog niet de mailsjablonen uit supabase/templates.",
  );
}
