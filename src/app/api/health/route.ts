import { connection } from "next/server";

import { env } from "@/env";
import { gezondheid } from "@/lib/gezondheid";
import { kiesOpslag } from "@/lib/offerte/opslag";

const opslag = kiesOpslag(env);

/** Voor de monitoring op de server: 200 als alles goed is, 503 als er iets aandacht vraagt. */
export async function GET(): Promise<Response> {
  // Bij elk verzoek opnieuw kijken, niet bij de build.
  await connection();
  const { http, body } = await gezondheid(opslag);
  return Response.json(body, {
    status: http,
    headers: { "Cache-Control": "no-store" },
  });
}
