/**
 * De formulieren van /beheer, als Server Components: ze posten naar de Server
 * Actions (src/app/beheer/acties.ts en beheerders/acties.ts), die alles
 * controleren en daarna doorsturen met een melding. Werkt ook zonder
 * JavaScript; alleen de verzendknop draait in de browser.
 */
import Image from "next/image";

import {
  bevestigKoppeling,
  controleerCode,
  inloggen,
  startKoppeling,
  stelWachtwoordIn,
  vraagHerstelAan,
} from "@/app/beheer/acties";
import {
  nodigUit,
  wijzigBeheerderActief,
  wijzigBeheerderRol,
} from "@/app/beheer/beheerders/acties";
import { VerzendKnop } from "@/components/beheer/verzend-knop";
import { Invoer, Keuzelijst } from "@/components/ui/velden";
import type { Rol } from "@/lib/beheer/toegang";

const formulierKlassen = "flex flex-col gap-6";

function Volgende({ volgende }: { volgende: string | undefined }) {
  return volgende ? (
    <input type="hidden" name="volgende" value={volgende} />
  ) : null;
}

function CodeVeld({ fout }: { fout?: string }) {
  return (
    <Invoer
      label="Code uit je code-app"
      naam="code"
      fout={fout}
      hint="Zes cijfers. De code verandert elke 30 seconden."
      verplicht
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9 ]*"
      maxLength={7}
      className="max-w-48 tracking-widest"
    />
  );
}

export function InlogFormulier({ volgende }: { volgende?: string }) {
  return (
    <form action={inloggen} className={formulierKlassen}>
      <Volgende volgende={volgende} />
      <Invoer
        label="E-mailadres"
        naam="email"
        type="email"
        autoComplete="username"
        verplicht
      />
      <Invoer
        label="Wachtwoord"
        naam="wachtwoord"
        type="password"
        autoComplete="current-password"
        verplicht
      />
      <div>
        <VerzendKnop>Inloggen</VerzendKnop>
      </div>
    </form>
  );
}

export function CodeFormulier({
  volgende,
  fout,
}: {
  volgende?: string;
  fout?: string;
}) {
  return (
    <form action={controleerCode} className={formulierKlassen}>
      <Volgende volgende={volgende} />
      <CodeVeld fout={fout} />
      <div>
        <VerzendKnop>Controleren</VerzendKnop>
      </div>
    </form>
  );
}

/** Een code-app koppelen, stap 1: Supabase maakt een sleutel. */
export function KoppelStart({ volgende }: { volgende?: string }) {
  return (
    <form action={startKoppeling} className={formulierKlassen}>
      <Volgende volgende={volgende} />
      <div>
        <VerzendKnop>Code-app koppelen</VerzendKnop>
      </div>
    </form>
  );
}

/**
 * Stap 2: de QR-code (op de server gemaakt), de sleutel om over te typen en
 * de eerste code. Id en sleutel staan in een httpOnly-cookie, niet in het
 * formulier.
 */
export function KoppelBevestig({
  volgende,
  qr,
  geheim,
  fout,
}: {
  volgende?: string;
  qr: string;
  geheim: string;
  fout?: string;
}) {
  return (
    <form action={bevestigKoppeling} className={formulierKlassen}>
      <Volgende volgende={volgende} />
      <ol className="flex list-decimal flex-col gap-4 pl-6">
        <li>
          Open je code-app en kies voor een nieuw account. Scan deze QR-code:
          <Image
            src={qr}
            alt="QR-code om de code-app aan je account te koppelen"
            width={200}
            height={200}
            unoptimized
            className="mt-3 rounded-veld border-2 border-vlak bg-wit p-2"
          />
        </li>
        <li>
          Lukt scannen niet? Typ dan deze sleutel over:{" "}
          <code className="font-semibold break-all">{geheim}</code>
        </li>
        <li>Vul hieronder de code in die je code-app nu toont.</li>
      </ol>
      <CodeVeld fout={fout} />
      <div>
        <VerzendKnop>Koppelen bevestigen</VerzendKnop>
      </div>
    </form>
  );
}

export function WachtwoordFormulier({
  email,
  fouten = {},
}: {
  email?: string;
  fouten?: { wachtwoord?: string; herhaling?: string };
}) {
  return (
    <form action={stelWachtwoordIn} className={formulierKlassen}>
      {/* Voor wachtwoordbeheerders: bij welk account dit wachtwoord hoort. */}
      {email ? (
        <input
          type="email"
          name="gebruiker"
          value={email}
          autoComplete="username"
          readOnly
          hidden
        />
      ) : null}
      <Invoer
        label="Nieuw wachtwoord"
        naam="wachtwoord"
        type="password"
        autoComplete="new-password"
        hint="Minstens 12 tekens, met letters en cijfers. Een zin van een paar woorden werkt goed."
        fout={fouten.wachtwoord}
        verplicht
      />
      <Invoer
        label="Herhaal je nieuwe wachtwoord"
        naam="herhaling"
        type="password"
        autoComplete="new-password"
        fout={fouten.herhaling}
        verplicht
      />
      <div>
        <VerzendKnop>Wachtwoord opslaan</VerzendKnop>
      </div>
    </form>
  );
}

export function HerstelFormulier({ fout }: { fout?: string }) {
  return (
    <form action={vraagHerstelAan} className={formulierKlassen}>
      <Invoer
        label="E-mailadres"
        naam="email"
        type="email"
        autoComplete="username"
        fout={fout}
        verplicht
      />
      <div>
        <VerzendKnop>Stuur een link</VerzendKnop>
      </div>
    </form>
  );
}

const rolOpties = [
  { waarde: "medewerker", label: "Medewerker" },
  { waarde: "eigenaar", label: "Eigenaar (beheert ook de beheerders)" },
] as const;

/** In de lijst: korte namen, zodat de keuzelijst ook smal past. */
const rolKorteOpties = [
  { waarde: "medewerker", label: "Medewerker" },
  { waarde: "eigenaar", label: "Eigenaar" },
] as const;

export function UitnodigFormulier({
  fouten = {},
}: {
  fouten?: { naam?: string; email?: string; rol?: string };
}) {
  return (
    <form action={nodigUit} className={formulierKlassen}>
      <Invoer
        label="Naam"
        naam="naam"
        autoComplete="off"
        maxLength={200}
        fout={fouten.naam}
        verplicht
      />
      <Invoer
        label="E-mailadres"
        naam="email"
        type="email"
        autoComplete="off"
        fout={fouten.email}
        verplicht
      />
      <Keuzelijst
        label="Rol"
        naam="rol"
        opties={rolOpties}
        defaultValue="medewerker"
        fout={fouten.rol}
        verplicht
      />
      <div>
        <VerzendKnop>Uitnodiging versturen</VerzendKnop>
      </div>
    </form>
  );
}

/**
 * Bij het eigen account: een vinkje in een eigen fieldset, vóór de knop van
 * hetzelfde formulier. `verplicht` laat de browser het afdwingen (ook zonder
 * JavaScript); de server controleert het altijd.
 */
function EigenBevestiging({
  id,
  legenda,
  tekst,
  verplicht,
}: {
  id: string;
  legenda: string;
  tekst: string;
  verplicht: boolean;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="font-semibold">{legenda}</legend>
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          id={id}
          name="bevestig"
          value="ja"
          required={verplicht || undefined}
          className="mt-1 size-5 shrink-0 accent-blauw"
        />
        <label htmlFor={id}>{tekst}</label>
      </div>
    </fieldset>
  );
}

/** Rol wijzigen en (de)activeren voor één beheerder in de lijst. */
export function BeheerderActies({
  gebruiker,
  naam,
  rol,
  actief,
  eigen,
}: {
  gebruiker: string;
  naam: string;
  rol: Rol;
  actief: boolean;
  /** Of dit het account van de ingelogde eigenaar zelf is. */
  eigen: boolean;
}) {
  return (
    <div className="flex flex-col gap-6">
      <form action={wijzigBeheerderRol} className="flex flex-col gap-3">
        <input type="hidden" name="gebruiker" value={gebruiker} />
        <Keuzelijst
          label={`Rol van ${naam}`}
          id={`rol-${gebruiker}`}
          naam="rol"
          opties={rolKorteOpties}
          defaultValue={rol}
        />
        {/* Niet verplicht: een eigenaar die eigenaar blijft, hoeft niets aan
            te vinken. Bij degraderen zonder vinkje meldt de server het. */}
        {eigen ? (
          <EigenBevestiging
            id={`rol-bevestig-${gebruiker}`}
            legenda="Je eigen rol"
            tekst="Ik weet dat ik als medewerker geen beheerders meer kan beheren."
            verplicht={false}
          />
        ) : null}
        <div>
          <VerzendKnop variant="secundair">Rol opslaan</VerzendKnop>
        </div>
      </form>
      <form action={wijzigBeheerderActief} className="flex flex-col gap-3">
        <input type="hidden" name="gebruiker" value={gebruiker} />
        <input type="hidden" name="actief" value={actief ? "nee" : "ja"} />
        {eigen && actief ? (
          <EigenBevestiging
            id={`actief-bevestig-${gebruiker}`}
            legenda="Je eigen account deactiveren"
            tekst="Ik weet dat ik na deactiveren zelf geen toegang meer heb."
            verplicht
          />
        ) : null}
        <div>
          <VerzendKnop variant="secundair">
            {actief ? `${naam} deactiveren` : `${naam} activeren`}
          </VerzendKnop>
        </div>
      </form>
    </div>
  );
}
