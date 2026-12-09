/**
 * De configuratie voor de VPS (deploy/): Caddy, systemd en het deployscript.
 * Geen echte server hier; wel de afspraken die tussen deze bestanden en de
 * code moeten kloppen: de body-limiet tegenover het formulier, het IP van de
 * bezoeker (IP_HEADER), geen cache op /beheer en /api, compressie, dezelfde
 * poort, netjes stoppen voor after(), en de volgorde van de deploy.
 */
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { nextConfig } from "../next.config";

const map = path.join(__dirname, "..", "deploy");
const lees = (naam: string) => readFileSync(path.join(map, naam), "utf8");
const caddy = lees("Caddyfile");
const dienst = lees("signup.service");
const deploy = lees("deploy.sh");
const migraties = lees("migraties.sh");
const serverVoorbeeld = lees("signup.env.example");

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
      /^ExecStart=\/usr\/bin\/env NODE_ENV=production \/usr\/bin\/node node_modules\/next\/dist\/bin\/next start --hostname 127\.0\.0\.1 --port \d+$/m,
    );
    expect(actief).toContain("WorkingDirectory=/srv/signup/current");
  });

  it("NODE_ENV is niet te overschrijven met het instellingenbestand", () => {
    // EnvironmentFile wint van Environment=; daarom staat NODE_ENV in de
    // opdracht zelf, en nergens als Environment=.
    expect(actief).not.toMatch(/^Environment=NODE_ENV/m);
    expect(actief).toMatch(/^ExecStart=\/usr\/bin\/env NODE_ENV=production /m);
    expect(serverVoorbeeld).not.toMatch(/^NODE_ENV=/m);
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

  it("voert het script van de opgehaalde versie uit, niet dat van de checkout", () => {
    const volgorde = [
      'git -C "$BASIS/repo" archive "$COMMIT"',
      'exec "$RELEASE/deploy/deploy.sh"',
      'RELEASE="$SIGNUP_DEPLOY_RELEASE"',
    ].map(plek);
    expect(volgorde).toEqual([...volgorde].sort((a, b) => a - b));
    expect(actief).toContain('if [[ -z "${SIGNUP_DEPLOY_RELEASE:-}" ]]');
  });

  it("accepteert alleen origin/<branch> of een volledige SHA", () => {
    expect(actief).toContain(
      '[[ ! "$REF" =~ ^origin/[A-Za-z0-9._/-]+$ && ! "$REF" =~ ^[0-9a-f]{40}$ ]]',
    );
  });

  it("installeert zonder instellingen, leest ze zonder source, en wisselt pas na de controles", () => {
    const volgorde = [
      "npm ci --include=dev --ignore-scripts",
      'lees_env_bestand "$ENV_BESTAND"',
      "npm run build",
      "npm run --silent supabase:schema",
      'wissel_naar "$RELEASE"',
      "gewisseld=true",
      'if ! sudo systemctl restart "$DIENST"; then\n  herstart_mislukt=true',
      "wacht_op_health || stop",
      'touch "$RELEASE/$OK_MARKERING"',
      "npm run --silent rooktest",
    ].map(plek);
    expect(volgorde).toEqual([...volgorde].sort((a, b) => a - b));
    // Het instellingenbestand wordt nooit door bash uitgevoerd.
    expect(actief).not.toMatch(/(^|\s)(\.|source)\s+"?\$ENV_BESTAND/m);
  });

  it("rolt terug bij een fout na het wisselen, en ruimt anders de halve release op", () => {
    expect(actief).toContain("trap bij_afloop EXIT");
    // Alleen een echte symlink als vorige versie (geen lus bij de eerste deploy).
    expect(actief).toMatch(
      /if \[\[ -L "\$BASIS\/current" \]\]; then\n\s+VORIGE="\$\(readlink -f "\$BASIS\/current"\)"/,
    );
    // Na het terugzetten ook op health wachten, en luid melden als dat faalt.
    expect(actief).toMatch(
      /if ! sudo systemctl restart "\$DIENST"; then\n\s+printf '\\nFOUT: sudo systemctl restart %s mislukte bij het terugzetten[^\n]*\n\s+elif wacht_op_health; then/,
    );
    expect(actief).toContain("OOK DE VORIGE VERSIE REAGEERT NIET");
    // Weigerde sudo of systemctl de herstart, dan draait het oude proces nog:
    // alleen de symlink terug, met een eigen melding (geen "offline").
    const herstart = actief.slice(
      actief.indexOf('if [[ "$herstart_mislukt" == true ]]; then'),
      actief.indexOf('if [[ -z "$VORIGE" ]]; then'),
    );
    expect(herstart).toContain('wissel_naar "$VORIGE"');
    expect(herstart).toContain("Het draaiende proces is niet herstart");
    expect(herstart).not.toContain('systemctl restart "$DIENST"\n');
    expect(herstart).not.toContain("OFFLINE");
    expect(actief).not.toContain("9>&-");
  });

  it("draait alleen met het echte slot, en nooit op de actieve release", () => {
    expect(actief).toContain(
      'if ! [[ /proc/self/fd/9 -ef "$BASIS/deploy.lock" ]] || ! flock -n 9 2>/dev/null; then',
    );
    expect(actief).toContain(
      'if [[ -L "$BASIS/current" && "$(readlink -f "$BASIS/current")" == "$RELEASE" ]]; then',
    );
    // Beide controles vóór de trap die de release kan verwijderen.
    expect(actief.indexOf("/proc/self/fd/9")).toBeLessThan(
      actief.indexOf("trap bij_afloop EXIT"),
    );
  });

  it("telt alleen gezonde releases bij de laatste 3", () => {
    expect(actief).toContain(
      'if [[ -f "$map/$OK_MARKERING" && $gezond -lt $BEWAREN ]]',
    );
  });

  it("controleert na de migraties precies de versie van de code", () => {
    const zonder = zonderCommentaar(migraties);
    expect(zonder.indexOf("supabase db push --dry-run")).toBeLessThan(
      zonder.indexOf("supabase db push\n"),
    );
    expect(zonder).toContain("npm run --silent supabase:schema -- --gelijk");
    expect(zonder).toContain("node_modules/.package-lock.json");
    // Zonder git-checkout weigeren, niet stil de controle overslaan.
    expect(zonder).toContain(
      "git rev-parse --verify --quiet HEAD >/dev/null ||",
    );
    expect(zonder).not.toContain("2>/dev/null)");
  });

  it("de scripts zijn uitvoerbaar", () => {
    for (const naam of ["deploy.sh", "migraties.sh"]) {
      expect(statSync(path.join(map, naam)).mode & 0o111).not.toBe(0);
    }
  });
});

describe("instellingen van de server lezen (deploy/env-lezen.sh)", () => {
  const voorbeeldPad = path.join(map, "signup.env.example");
  const tijdelijk = mkdtempSync(path.join(tmpdir(), "signup-env-"));
  afterAll(() => rmSync(tijdelijk, { recursive: true, force: true }));

  /** Leest een bestand zoals deploy.sh en geeft de variabelen of de fout. */
  function leesEnv(inhoud: string): { ok: boolean; uit: string } {
    const bestand = path.join(tijdelijk, `env-${Math.random()}`);
    writeFileSync(bestand, inhoud);
    const script = `. "${path.join(map, "env-lezen.sh")}"; lees_env_bestand "$1" "$2" && env`;
    const uitkomst = spawnSync(
      "bash",
      ["-c", script, "bash", bestand, voorbeeldPad],
      {
        encoding: "utf8",
        // Een kale omgeving: alleen wat het bestand zet, komt in de uitvoer.
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin", NODE_ENV: "test" },
      },
    );
    return {
      ok: uitkomst.status === 0,
      uit: `${uitkomst.stdout}${uitkomst.stderr}`,
    };
  }

  it("leest het voorbeeld voor de server zelf", () => {
    const { ok, uit } = leesEnv(serverVoorbeeld);
    expect(ok, uit).toBe(true);
    expect(uit).toContain("APP_NAME=SignUp Reclame\n");
    expect(uit).toContain("APP_URL=https://www.sign-up.nl\n");
  });

  it("noemt dezelfde instellingen als .env.example, zonder NODE_ENV", () => {
    const namen = (tekst: string) =>
      [...tekst.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)]
        .map((treffer) => treffer[1])
        .sort();
    const algemeen = readFileSync(
      path.join(__dirname, "..", ".env.example"),
      "utf8",
    );
    expect(namen(serverVoorbeeld)).toEqual(
      namen(algemeen).filter((naam) => naam !== "NODE_ENV"),
    );
  });

  it("leest waarden letterlijk, zoals systemd", () => {
    const { ok, uit } = leesEnv(
      '# commentaar\n; ook commentaar\n\n   \n\t\n  # ingesprongen commentaar\n\t; ook ingesprongen\nMAIL_FROM="SignUp Reclame <offerte@sign-up.nl>"\nSANITY_WEBHOOK_SECRET="met # en spaties"\nNODE_ENV=production\nRESEND_API_KEY=re_abc_123',
    );
    expect(ok, uit).toBe(true);
    expect(uit).toContain("MAIL_FROM=SignUp Reclame <offerte@sign-up.nl>\n");
    expect(uit).toContain("SANITY_WEBHOOK_SECRET=met # en spaties\n");
    expect(uit).toContain("RESEND_API_KEY=re_abc_123\n");
  });

  it.each([
    ["een spatie zonder aanhalingstekens", "APP_NAME=SignUp Reclame"],
    ["een opdracht", "APP_NAME=$(touch /tmp/rooktest-niet)"],
    ["backticks", 'APP_NAME="`id`"'],
    ["een $ tussen aanhalingstekens", 'APP_NAME="a$b"'],
    ["enkele aanhalingstekens", "APP_NAME='SignUp'"],
    ["een backslash", 'APP_NAME="a\\\\b"'],
    ["spaties rond =", "APP_NAME = x"],
    ["commentaar achter een waarde", "APP_URL=https://www.sign-up.nl # prod"],
    ["een carriage return", "APP_URL=https://www.sign-up.nl\r"],
    ["een ingesprongen instelling", "  APP_NAME=x"],
  ])("weigert %s, zonder de inhoud te tonen", (_naam, regel) => {
    const { ok, uit } = leesEnv(`APP_URL=https://www.sign-up.nl\n${regel}\n`);
    expect(ok).toBe(false);
    expect(uit).toContain("regel 2");
    expect(uit).not.toContain("touch");
  });

  it("weigert NODE_ENV anders dan production", () => {
    const { ok, uit } = leesEnv("NODE_ENV=development\n");
    expect(ok).toBe(false);
    expect(uit).toContain("NODE_ENV moet production zijn");
  });

  it("weigert namen die geen instelling van de site zijn", () => {
    for (const naam of ["PATH", "NODE_OPTIONS", "BASH_ENV"]) {
      const { ok, uit } = leesEnv(`${naam}=/tmp/x\n`);
      expect(ok).toBe(false);
      expect(uit).toContain(`${naam} is geen instelling van de site`);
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
