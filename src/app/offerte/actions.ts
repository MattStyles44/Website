"use server";

import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { headers } from "next/headers";

import { env } from "@/env";
import { standaardTransport } from "@/lib/mail";
import type { Velden } from "@/lib/offerte/aanvraag";
import { kiesOpslag } from "@/lib/offerte/opslag";
import { maakRateLimiter } from "@/lib/offerte/spam";
import type { Bestand } from "@/lib/offerte/uploads";
import { verwerkAanvraag, type VerwerkResultaat } from "@/lib/offerte/verwerk";

// Maximaal 5 geldige aanvragen per uur, per IP-adres en per e-mailadres. De
// site draait als één serverproces op de VPS, dus de telling in het geheugen
// geldt voor alle bezoekers (en begint opnieuw na een herstart).
const limiter = maakRateLimiter({ max: 5, vensterMs: 60 * 60 * 1000 });
const opslag = kiesOpslag(env);

/** Server Action voor het offerteformulier, met de signatuur van `useActionState`. */
export async function verstuurOfferte(
  vorige: VerwerkResultaat | null,
  formData: FormData,
): Promise<VerwerkResultaat> {
  const tekstvelden = new Map<string, string>();
  const bestanden: Bestand[] = [];

  for (const [naam, waarde] of formData.entries()) {
    if (typeof waarde === "string") {
      // Bij dubbele namen telt de eerste waarde, zoals bij formData.get().
      if (!tekstvelden.has(naam)) tekstvelden.set(naam, waarde);
    } else if (naam === "bestanden") {
      bestanden.push({
        naam: waarde.name,
        type: waarde.type,
        inhoud: new Uint8Array(await waarde.arrayBuffer()),
      });
    }
  }
  const velden: Velden = Object.fromEntries(tekstvelden);

  const ip = bezoekerIp(await headers());

  return verwerkAanvraag(
    { velden, bestanden, ip },
    {
      opslag,
      transport: standaardTransport,
      limiter,
      nu: new Date(),
      maakId: randomUUID,
    },
  );
}

/**
 * Het IP-adres van de bezoeker, uit `X-Real-IP`. Die header zet de reverse
 * proxy op de server (Caddy of nginx) zelf, en overschrijft wat de bezoeker
 * meestuurt. `X-Forwarded-For` kan de bezoeker vervalsen en wordt daarom niet
 * gebruikt. Zonder geldig adres: `undefined` (dan telt alleen de limiet per
 * e-mailadres).
 */
function bezoekerIp(koppen: Headers): string | undefined {
  const waarde = koppen.get("x-real-ip")?.trim();
  return waarde !== undefined && isIP(waarde) !== 0 ? waarde : undefined;
}
