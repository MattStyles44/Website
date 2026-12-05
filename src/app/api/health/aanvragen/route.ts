import { connection } from "next/server";

import { env } from "@/env";
import { gezondheid } from "@/lib/gezondheid";
import { kiesOpslag } from "@/lib/offerte/kies-opslag";

const opslag = kiesOpslag(env);

/**
 * Voor een uptime-monitor die alarm slaat: 503 als de interne mail van een of
 * meer aanvragen niet is aangekomen. Niet gebruiken als healthcheck van de
 * host (zie /api/health): de markering blijft staan tot iemand die weghaalt.
 */
export async function GET(): Promise<Response> {
  // Bij elk verzoek opnieuw kijken, niet bij de build.
  await connection();
  const { http, body } = await gezondheid(opslag);
  return Response.json(body, {
    status: http,
    headers: { "Cache-Control": "no-store" },
  });
}
