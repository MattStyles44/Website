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
  supabaseBeheerdersOpslag,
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
  if (!invoer.success) {
    const veld = invoer.error.issues[0]?.path[0];
    terug(
      veld === "naam"
        ? "uitnodigen-naam"
        : veld === "rol"
          ? "uitnodigen-rol"
          : "uitnodigen-email",
    );
  }

  const uitkomst = await nodigBeheerderUit(
    {
      opslag: supabaseBeheerdersOpslag(client),
      uitnodiger: supabaseUitnodiger(maakServiceClient(env)),
    },
    invoer.data,
  );
  if ("fout" in uitkomst) {
    terug(
      uitkomst.fout === "bestaat-al"
        ? "uitnodigen-bestaat"
        : uitkomst.fout === "mail-mislukt"
          ? "uitnodigen-mail-mislukt"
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

/**
 * Een eigenaar die zichzelf degradeert of deactiveert, sluit zichzelf (deels)
 * buiten. Dat moet hij in het formulier eerst aanvinken.
 */
function eigenWijzigingBevestigd(
  formData: FormData,
  eigen: boolean,
  verliestRechten: boolean,
): boolean {
  return !eigen || !verliestRechten || formData.get("bevestig") === "ja";
}

export async function wijzigBeheerderRol(formData: FormData): Promise<void> {
  const { client, beheerder } = await eigenaar();
  const invoer = rolWijzigSchema.safeParse(
    leesVelden(formData, ["gebruiker", "rol"]),
  );
  if (!invoer.success) terug("wijzigen-mislukt");
  const eigen = invoer.data.gebruiker === beheerder.gebruikerId;
  if (
    !eigenWijzigingBevestigd(formData, eigen, invoer.data.rol !== "eigenaar")
  ) {
    terug("bevestig-eigen-wijziging");
  }
  naWijziging(
    await wijzigRol(client, invoer.data.gebruiker, invoer.data.rol),
    "rol-gewijzigd",
  );
}

export async function wijzigBeheerderActief(formData: FormData): Promise<void> {
  const { client, beheerder } = await eigenaar();
  const invoer = actiefWijzigSchema.safeParse(
    leesVelden(formData, ["gebruiker", "actief"]),
  );
  if (!invoer.success) terug("wijzigen-mislukt");
  const eigen = invoer.data.gebruiker === beheerder.gebruikerId;
  if (!eigenWijzigingBevestigd(formData, eigen, !invoer.data.actief)) {
    terug("bevestig-eigen-wijziging");
  }
  naWijziging(
    await wijzigActief(client, invoer.data.gebruiker, invoer.data.actief),
    invoer.data.actief ? "geactiveerd" : "gedeactiveerd",
  );
}
