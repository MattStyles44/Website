"use server";

/**
 * Server Actions voor het beheren van beheerders. Alleen voor een actieve
 * eigenaar met code-app; elke actie controleert dat zelf (actieBeheerder).
 * Wijzigingen gaan met de JWT van de eigenaar (RLS en logboek), alleen de
 * uitnodigingsmail met de geheime sleutel. Daarna altijd terug naar de lijst
 * met een melding (Post/Redirect/Get, ook zonder JavaScript).
 */
import { redirect } from "next/navigation";

import { env } from "@/env";
import {
  nodigBeheerderUit,
  supabaseUitnodiger,
  wijzigActief,
  wijzigRol,
  type Uitkomst,
} from "@/lib/beheer/beheerders";
import { metMelding, type MeldingCode } from "@/lib/beheer/meldingen";
import { beheerPaden } from "@/lib/beheer/paden";
import {
  actiefWijzigSchema,
  leesVelden,
  rolWijzigSchema,
  uitnodigSchema,
} from "@/lib/beheer/schemas";
import { actieBeheerder } from "@/lib/beheer/sessie";
import { heeftSupabase, maakServiceClient } from "@/lib/supabase/server";

function terug(code: MeldingCode): never {
  redirect(metMelding(beheerPaden.beheerders, code));
}

async function eigenaar() {
  const toegang = await actieBeheerder("eigenaar");
  if (toegang === undefined) terug("geen-eigenaar");
  return toegang;
}

export async function nodigUit(formData: FormData): Promise<void> {
  const { client } = await eigenaar();
  if (!heeftSupabase(env)) terug("uitnodigen-geen-sleutel");

  const invoer = uitnodigSchema.safeParse(
    leesVelden(formData, ["naam", "email", "rol"]),
  );
  if (!invoer.success) terug("uitnodigen-gegevens");

  const uitkomst = await nodigBeheerderUit(
    { client, uitnodiger: supabaseUitnodiger(maakServiceClient(env)) },
    invoer.data,
  );
  if ("fout" in uitkomst) {
    terug(
      uitkomst.fout === "bestaat-al"
        ? "uitnodigen-bestaat"
        : "uitnodigen-mislukt",
    );
  }
  terug(uitkomst.waarde);
}

function naWijziging(uitkomst: Uitkomst, gelukt: MeldingCode): never {
  if ("fout" in uitkomst) {
    terug(
      uitkomst.fout === "laatste-eigenaar"
        ? "laatste-eigenaar"
        : "wijzigen-mislukt",
    );
  }
  terug(gelukt);
}

export async function wijzigBeheerderRol(formData: FormData): Promise<void> {
  const { client } = await eigenaar();
  const invoer = rolWijzigSchema.safeParse(
    leesVelden(formData, ["gebruiker", "rol"]),
  );
  if (!invoer.success) terug("wijzigen-mislukt");
  naWijziging(
    await wijzigRol(client, invoer.data.gebruiker, invoer.data.rol),
    "rol-gewijzigd",
  );
}

export async function wijzigBeheerderActief(formData: FormData): Promise<void> {
  const { client } = await eigenaar();
  const invoer = actiefWijzigSchema.safeParse(
    leesVelden(formData, ["gebruiker", "actief"]),
  );
  if (!invoer.success) terug("wijzigen-mislukt");
  naWijziging(
    await wijzigActief(client, invoer.data.gebruiker, invoer.data.actief),
    invoer.data.actief ? "geactiveerd" : "gedeactiveerd",
  );
}
