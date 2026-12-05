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

/** De HTML van de nieuwste mail aan dit adres, of undefined. */
async function nieuwsteMail(
  mailpit: string,
  aan: string,
): Promise<string | undefined> {
  const antwoord = await fetch(`${mailpit}/api/v1/messages?limit=200`);
  const lijst = (await antwoord.json()) as { messages: Bericht[] };
  const bericht = lijst.messages.find((m) =>
    m.To.some((ontvanger) => ontvanger.Address.toLowerCase() === aan),
  );
  if (bericht === undefined) return undefined;
  const volledig = (await (
    await fetch(`${mailpit}/api/v1/message/${bericht.ID}`)
  ).json()) as { HTML: string };
  return volledig.HTML;
}

function bevestigLink(html: string): URL | undefined {
  const href = /href="([^"]*\/beheer\/bevestigen[^"]*)"/.exec(html)?.[1];
  return href ? new URL(href.replaceAll("&amp;", "&")) : undefined;
}

const wacht = (ms: number) => new Promise((klaar) => setTimeout(klaar, ms));

/** De link naar /beheer/bevestigen uit de nieuwste mail aan dit adres. */
export async function linkUitMail(mailpit: string, aan: string): Promise<URL> {
  const adres = aan.toLowerCase();
  for (let poging = 0; poging < 60; poging += 1) {
    const html = await nieuwsteMail(mailpit, adres);
    const link = html === undefined ? undefined : bevestigLink(html);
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
      const html = await nieuwsteMail(mailpit, adres);
      if (html !== undefined) {
        gevonden = true;
        if (bevestigLink(html)) {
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
