/**
 * De configuratie voor de VPS (deploy/): Caddy, systemd en het deployscript.
 * Geen echte server hier; wel de afspraken die tussen deze bestanden en de
 * code moeten kloppen: de body-limiet tegenover het formulier, het IP van de
 * bezoeker (IP_HEADER), geen cache op /beheer en /api, compressie, dezelfde
 * poort, netjes stoppen voor after(), en de volgorde van de deploy.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { nextConfig } from "../next.config";

const map = path.join(__dirname, "..", "deploy");
const lees = (naam: string) => readFileSync(path.join(map, naam), "utf8");
const caddy = lees("Caddyfile");
const dienst = lees("signup.service");
const deploy = lees("deploy.sh");
const migraties = lees("migraties.sh");

/** Regels zonder commentaar (Caddy en systemd gebruiken allebei #). */
function zonderCommentaar(tekst: string): string {
  return tekst
    .split("\n")
    .filter((regel) => !regel.trim().startsWith("#"))
    .join("\n");
}

/** Een grootte als "21mb" (Next.js, 1024-tallig) of "22MiB"/"21MB" (Caddy). */
function bytes(waarde: string): number {
  const deel = /^(\d+(?:\.\d+)?)\s*([a-z]*)$/i.exec(waarde.trim());
  if (deel === null) throw new Error(`Onleesbare grootte: ${waarde}`);
  const getal = Number(deel[1]);
  const eenheid = (deel[2] ?? "").toLowerCase();
  const factoren: Record<string, number> = {
    "": 1,
    b: 1,
    kib: 1024,
    mib: 1024 ** 2,
    gib: 1024 ** 3,
    // Caddy rekent KB/MB/GB in duizendtallen.
    kb: 1000,
    mb: 1000 ** 2,
    gb: 1000 ** 3,
  };
  const factor = factoren[eenheid];
  if (factor === undefined) throw new Error(`Onbekende eenheid: ${waarde}`);
  return getal * factor;
}

/** Next.js leest "21mb" met het pakket bytes: 1024-tallig. */
function nextBytes(waarde: string | number): number {
  if (typeof waarde === "number") return waarde;
  const deel = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)$/i.exec(waarde.trim());
  if (deel === null) throw new Error(`Onleesbare grootte: ${waarde}`);
  const machten = { b: 0, kb: 1, mb: 2, gb: 3 } as const;
  const eenheid = (deel[2] ?? "b").toLowerCase() as keyof typeof machten;
  return Number(deel[1]) * 1024 ** machten[eenheid];
}

describe("Caddyfile", () => {
  const actief = zonderCommentaar(caddy);

  it("laat minstens zoveel door als het formulier mag sturen", () => {
    const limiet = /max_size\s+(\S+)/.exec(actief)?.[1];
    expect(limiet).toBeDefined();
    const formulier = nextConfig.experimental?.serverActions?.bodySizeLimit;
    expect(formulier).toBeDefined();
    expect(bytes(limiet ?? "0")).toBeGreaterThanOrEqual(
      nextBytes(formulier ?? 0),
    );
    // De formulierlimiet zelf (20 MiB aan bestanden) past er ook in.
    expect(bytes(limiet ?? "0")).toBeGreaterThan(20 * 1024 ** 2);
  });

  it("overschrijft X-Real-IP met het echte adres van de bezoeker", () => {
    expect(actief).toMatch(/header_up\s+X-Real-IP\s+\{remote_host\}/);
  });

  it("zet geen cache op /beheer en /api, na het antwoord van Next.js", () => {
    expect(actief).toMatch(/@beheer\s+path\s+\/beheer\s+\/beheer\/\*/);
    expect(actief).toMatch(
      /header\s+@beheer\s+>Cache-Control\s+"private, no-store"/,
    );
    expect(actief).toMatch(/@api\s+path\s+\/api\/\*/);
    expect(actief).toMatch(/header\s+@api\s+>Cache-Control\s+"no-store"/);
    // Verder geen eigen cacheregels: Next.js bepaalt Cache-Control.
    expect(actief.match(/Cache-Control/g)).toHaveLength(2);
  });

  it("comprimeert, en Next.js doet dat dan niet zelf", () => {
    expect(actief).toMatch(/encode\s+zstd\s+gzip/);
    expect(nextConfig.compress).toBe(false);
  });

  it("stuurt door naar de poort van de dienst, ook tijdens een herstart", () => {
    const poort = /reverse_proxy\s+127\.0\.0\.1:(\d+)/.exec(actief)?.[1];
    expect(dienst).toContain(`--port ${poort}`);
    expect(deploy).toContain(`SIGNUP_POORT:-${poort}`);
    expect(actief).toMatch(/lb_try_duration\s+\d+s/);
    expect(actief).toMatch(/flush_interval\s+-1/);
  });

  it("alleen www is de site; zonder www stuurt door", () => {
    expect(actief).toMatch(/^www\.sign-up\.nl \{/m);
    expect(actief).toMatch(
      /^sign-up\.nl \{\n\s+redir https:\/\/www\.sign-up\.nl\{uri\} permanent/m,
    );
  });

  it("schrijft geen toegangslog met IP-adressen", () => {
    expect(actief).not.toMatch(/^\s*log\b/m);
  });
});

describe("systemd-dienst", () => {
  const actief = zonderCommentaar(dienst);

  it("start next start alleen op localhost, rechtstreeks met node", () => {
    expect(actief).toMatch(
      /^ExecStart=\/usr\/bin\/node node_modules\/next\/dist\/bin\/next start --hostname 127\.0\.0\.1 --port \d+$/m,
    );
    expect(actief).toContain("WorkingDirectory=/srv/signup/current");
    expect(actief).toContain("Environment=NODE_ENV=production");
  });

  it("stopt netjes, zodat after()-werk afrondt", () => {
    expect(actief).toContain("KillSignal=SIGTERM");
    const wachten = Number(/^TimeoutStopSec=(\d+)$/m.exec(actief)?.[1]);
    // De Next.js-docs raden 10 tot 30 seconden aan.
    expect(wachten).toBeGreaterThanOrEqual(10);
    // Next.js stopt na SIGTERM met code 143: dat is geen fout.
    expect(actief).toContain("SuccessExitStatus=143");
  });

  it("geeft DATA_DIR uit .env.example als eigen map", () => {
    expect(actief).toContain("StateDirectory=signup");
    expect(
      readFileSync(path.join(__dirname, "..", ".env.example"), "utf8"),
    ).toContain("/var/lib/signup");
  });

  it("leest de instellingen uit een bestand buiten de repository", () => {
    expect(actief).toContain("EnvironmentFile=/etc/signup/signup.env");
    expect(deploy).toContain("/etc/signup/signup.env");
  });
});

describe("deployscript", () => {
  const actief = zonderCommentaar(deploy);
  const plek = (tekst: string) => {
    const index = actief.indexOf(tekst);
    expect(index, tekst).toBeGreaterThanOrEqual(0);
    return index;
  };

  it("stopt bij de eerste fout", () => {
    expect(actief).toContain("set -euo pipefail");
    expect(migraties).toContain("set -euo pipefail");
  });

  it("bouwt, controleert het schema, wisselt en wacht dan op health", () => {
    const volgorde = [
      '. "$ENV_BESTAND"',
      "npm ci --include=dev",
      "npm run build",
      "npm run --silent supabase:schema",
      'mv -Tf "$BASIS/current.nieuw" "$BASIS/current"',
      'sudo systemctl restart "$DIENST"',
      "/api/health",
      "npm run --silent rooktest",
    ].map(plek);
    expect(volgorde).toEqual([...volgorde].sort((a, b) => a - b));
  });

  it("controleert na de migraties precies de versie van de code", () => {
    const zonder = zonderCommentaar(migraties);
    expect(zonder.indexOf("supabase db push --dry-run")).toBeLessThan(
      zonder.indexOf("supabase db push\n"),
    );
    expect(zonder).toContain("npm run --silent supabase:schema -- --gelijk");
  });

  it("de scripts zijn uitvoerbaar", () => {
    for (const naam of ["deploy.sh", "migraties.sh"]) {
      expect(statSync(path.join(map, naam)).mode & 0o111).not.toBe(0);
    }
  });
});

describe("geen geheimen in deploy/", () => {
  it("bevat geen sleutels of wachtwoorden", () => {
    for (const naam of readdirSync(map)) {
      const tekst = lees(naam);
      expect(tekst, naam).not.toMatch(/\bre_[A-Za-z0-9_]{8,}/);
      expect(tekst, naam).not.toMatch(/sb_(secret|publishable)_[A-Za-z0-9]/);
      expect(tekst, naam).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/);
    }
  });
});
