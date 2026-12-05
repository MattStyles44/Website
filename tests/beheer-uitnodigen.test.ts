import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  nodigBeheerderUit,
  type BeheerdersOpslag,
  type Uitnodiger,
} from "@/lib/beheer/beheerders";

const invoer = {
  naam: "Piet",
  email: "piet@voorbeeld.nl",
  rol: "medewerker" as const,
};

function nepUitnodiger(deel: Partial<Uitnodiger> = {}) {
  return {
    maakAccount: vi.fn<Uitnodiger["maakAccount"]>(async () => ({
      id: "nieuw",
    })),
    zoekOnbevestigd: vi.fn<Uitnodiger["zoekOnbevestigd"]>(async () => ({
      id: "bestaand",
    })),
    stuurMail: vi.fn<Uitnodiger["stuurMail"]>(async () => ({ ok: true })),
    verwijder: vi.fn<Uitnodiger["verwijder"]>(async () => undefined),
    ...deel,
  };
}

function nepOpslag(uitkomst: Awaited<ReturnType<BeheerdersOpslag["voegToe"]>>) {
  return { voegToe: vi.fn<BeheerdersOpslag["voegToe"]>(async () => uitkomst) };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("nodigBeheerderUit", () => {
  it("maakt eerst het account, dan de rij, en stuurt pas dan de mail", async () => {
    const volgorde: string[] = [];
    const uitnodiger = nepUitnodiger({
      maakAccount: async () => (volgorde.push("account"), { id: "nieuw" }),
      stuurMail: async () => (volgorde.push("mail"), { ok: true }),
    });
    const opslag: BeheerdersOpslag = {
      voegToe: async (rij) => {
        volgorde.push(`rij ${rij.user_id} ${rij.rol}`);
        return "toegevoegd";
      },
    };
    expect(await nodigBeheerderUit({ opslag, uitnodiger }, invoer)).toEqual({
      ok: true,
      waarde: "uitgenodigd",
    });
    expect(volgorde).toEqual(["account", "rij nieuw medewerker", "mail"]);
  });

  it("verwijdert een zelf aangemaakt account als de rij niet lukt, zonder mail", async () => {
    const uitnodiger = nepUitnodiger();
    const uitkomst = await nodigBeheerderUit(
      { opslag: nepOpslag("mislukt"), uitnodiger },
      invoer,
    );
    expect(uitkomst).toEqual({ fout: "mislukt" });
    expect(uitnodiger.verwijder).toHaveBeenCalledWith("nieuw");
    expect(uitnodiger.stuurMail).not.toHaveBeenCalled();
  });

  it("verwijdert nooit een account dat het niet zelf aanmaakte", async () => {
    const uitnodiger = nepUitnodiger({
      maakAccount: async () => ({ fout: "bestaat", melding: "email_exists" }),
    });
    const uitkomst = await nodigBeheerderUit(
      { opslag: nepOpslag("mislukt"), uitnodiger },
      invoer,
    );
    expect(uitkomst).toEqual({ fout: "mislukt" });
    expect(uitnodiger.verwijder).not.toHaveBeenCalled();
  });

  it("behandelt een bestaande rij (herhaling of tegelijk) als opnieuw verstuurd", async () => {
    const uitnodiger = nepUitnodiger({
      maakAccount: async () => ({ fout: "bestaat", melding: "email_exists" }),
    });
    const opslag = nepOpslag("bestond");
    expect(await nodigBeheerderUit({ opslag, uitnodiger }, invoer)).toEqual({
      ok: true,
      waarde: "opnieuw-verstuurd",
    });
    expect(opslag.voegToe).toHaveBeenCalledWith({
      user_id: "bestaand",
      naam: "Piet",
      rol: "medewerker",
    });
    expect(uitnodiger.stuurMail).toHaveBeenCalledWith("piet@voorbeeld.nl");
    expect(uitnodiger.verwijder).not.toHaveBeenCalled();
  });

  it("verdraagt twee gelijktijdige uitnodigingen: niemand verwijdert iets", async () => {
    // Eén verzoek maakt het account; het andere krijgt een fout (bij
    // Supabase soms een databasefout in plaats van email_exists) en zoekt
    // het bestaande account op. De tweede rij botst (23505).
    let aangemaakt = false;
    let rijen = 0;
    const uitnodiger = nepUitnodiger({
      maakAccount: async () => {
        if (aangemaakt) return { fout: "mislukt", melding: "Database error" };
        aangemaakt = true;
        return { id: "nieuw" };
      },
      zoekOnbevestigd: async () => ({ id: "nieuw" }),
    });
    const opslag: BeheerdersOpslag = {
      voegToe: async () => (rijen++ === 0 ? "toegevoegd" : "bestond"),
    };
    const uitkomsten = await Promise.all([
      nodigBeheerderUit({ opslag, uitnodiger }, invoer),
      nodigBeheerderUit({ opslag, uitnodiger }, invoer),
    ]);
    expect(
      uitkomsten.map((u) => ("ok" in u ? u.waarde : u.fout)).sort(),
    ).toEqual(["opnieuw-verstuurd", "uitgenodigd"]);
    expect(uitnodiger.verwijder).not.toHaveBeenCalled();
  });

  it("weigert een account dat al in gebruik is, zonder rij of mail", async () => {
    const uitnodiger = nepUitnodiger({
      maakAccount: async () => ({ fout: "bestaat", melding: "email_exists" }),
      zoekOnbevestigd: async () => ({
        fout: "bevestigd",
        melding: "in gebruik",
      }),
    });
    const opslag = nepOpslag("toegevoegd");
    expect(await nodigBeheerderUit({ opslag, uitnodiger }, invoer)).toEqual({
      fout: "bestaat-al",
    });
    expect(opslag.voegToe).not.toHaveBeenCalled();
    expect(uitnodiger.stuurMail).not.toHaveBeenCalled();
  });

  it("meldt een mislukte mail, maar laat account en rij staan", async () => {
    const uitnodiger = nepUitnodiger({
      stuurMail: async () => ({ fout: "SMTP onbereikbaar" }),
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(
      await nodigBeheerderUit(
        { opslag: nepOpslag("toegevoegd"), uitnodiger },
        invoer,
      ),
    ).toEqual({ fout: "mail-mislukt" });
    expect(uitnodiger.verwijder).not.toHaveBeenCalled();
  });
});
