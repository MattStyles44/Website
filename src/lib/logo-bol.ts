import { merkKleuren } from "@/content/merk";
import { logoKader, logoPaden } from "@/lib/logo-paden";

/**
 * De logo-bol op de homepage: een bol van puntjes en lijnen met het logo als
 * band eromheen, getekend op drie canvassen. Het component
 * (src/components/logo-bol.tsx) levert alleen de elementen; al het tekenwerk
 * staat hier.
 */

export type Vec = readonly [number, number, number];

export const bolInstellingen = {
  /** Eén keer rond in 24 seconden. */
  rondeMs: 24_000,
  /** De bol staat iets gekanteld; klein genoeg dat de band recht leesbaar blijft. */
  kantelX: -0.12,
  kantelZ: -0.05,
  /** Het logo staat drie keer achter elkaar rond de bol, zodat vooraan altijd een heel logo staat. */
  herhalingen: 3,
  /** Vaste toeval: de bol ziet er elke keer hetzelfde uit. */
  zaad: 20_261_128,
} as const;

/** Voorspelbare toeval (mulberry32): dezelfde start geeft dezelfde reeks, tussen 0 en 1. */
export function maakToeval(zaad: number): () => number {
  let z = zaad | 0;
  return () => {
    z = (z + 0x6d2b79f5) | 0;
    let t = Math.imul(z ^ (z >>> 15), 1 | z);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const norm = (v: Vec): Vec => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const kruis = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const hoekTussen = (a: Vec, b: Vec) =>
  Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
/** Een punt op de grote cirkel tussen a en b: zo volgen de lijnen het oppervlak. */
const slerp = (a: Vec, b: Vec, t: number): Vec => {
  const h = hoekTussen(a, b);
  const s = Math.sin(h);
  if (s < 1e-6) return a;
  const p = Math.sin((1 - t) * h) / s;
  const q = Math.sin(t * h) / s;
  return [a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q];
};

export interface BolPunt {
  p: Vec;
  /** Straal in beeldpunten bij een bol van 180 px. */
  r: number;
}

export interface BolModel {
  puntjes: BolPunt[];
  knopen: BolPunt[];
  /** Verbindingen tussen knopen, elk als reeks punten over het oppervlak. */
  lijnen: Vec[][];
  /** Lange, vage bogen over de bol. */
  bogen: Vec[][];
}

/** Alle punten en lijnen van de bol, op een bol met straal 1. */
export function maakBol(zaad: number = bolInstellingen.zaad): BolModel {
  const toeval = maakToeval(zaad);
  const opBol = (): Vec => {
    const z = toeval() * 2 - 1;
    const a = toeval() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    return [r * Math.cos(a), z, r * Math.sin(a)];
  };

  // Velden van fijne puntjes in een raster, plus losse puntjes verspreid over de bol.
  const puntjes: BolPunt[] = [];
  for (let veld = 0; veld < 6; veld++) {
    const c = opBol();
    const e1 = norm(kruis(c, Math.abs(c[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    const e2 = kruis(c, e1);
    const straal = 0.32 + toeval() * 0.3;
    const stap = 0.042;
    const golf = toeval() * 6;
    for (let i = -14; i <= 14; i++) {
      for (let j = -14; j <= 14; j++) {
        const x = i * stap;
        const y = j * stap;
        const rand =
          straal * (0.8 + 0.25 * Math.sin(Math.atan2(y, x) * 3 + golf));
        if (Math.hypot(x, y) > rand || toeval() < 0.18) continue;
        puntjes.push({
          p: norm([
            c[0] + x * e1[0] + y * e2[0],
            c[1] + x * e1[1] + y * e2[1],
            c[2] + x * e1[2] + y * e2[2],
          ]),
          r: 0.7 + toeval() * 0.5,
        });
      }
    }
  }
  for (let i = 0; i < 160; i++) {
    puntjes.push({ p: opBol(), r: 0.6 + toeval() * 0.5 });
  }

  // Een netwerk van grotere knopen, elk verbonden met zijn twee naaste buren.
  const knopen: BolPunt[] = Array.from({ length: 64 }, () => ({
    p: opBol(),
    r: 1.2 + toeval() ** 3 * 3,
  }));
  const lijnen: Vec[][] = [];
  knopen.forEach((knoop, i) => {
    knopen
      .map((ander, j) => ({ ander, j, h: hoekTussen(knoop.p, ander.p) }))
      .filter(({ j, h }) => j > i && h < 0.55)
      .sort((a, b) => a.h - b.h)
      .slice(0, 2)
      .forEach(({ ander }) =>
        lijnen.push(
          Array.from({ length: 7 }, (_, t) => slerp(knoop.p, ander.p, t / 6)),
        ),
      );
  });

  const bogen: Vec[][] = Array.from({ length: 4 }, () => {
    const n = opBol();
    const e1 = norm(kruis(n, [0, 1, 0.3]));
    const e2 = kruis(n, e1);
    const van = toeval() * 6;
    const lengte = 1.6 + toeval() * 2.2;
    return Array.from({ length: 48 }, (_, t): Vec => {
      const a = van + (lengte * t) / 47;
      const c = Math.cos(a);
      const s = Math.sin(a);
      return [
        e1[0] * c + e2[0] * s,
        e1[1] * c + e2[1] * s,
        e1[2] * c + e2[2] * s,
      ];
    });
  });

  return { puntjes, knopen, lijnen, bogen };
}

/** Draait een punt om de verticale as (de ronde) en daarna over de kanteling. */
export function maakDraaier(
  hoek: number,
  kantelX: number = bolInstellingen.kantelX,
  kantelZ: number = bolInstellingen.kantelZ,
): (v: Vec) => Vec {
  const cy = Math.cos(hoek);
  const sy = Math.sin(hoek);
  const cx = Math.cos(kantelX);
  const sx = Math.sin(kantelX);
  const cz = Math.cos(kantelZ);
  const sz = Math.sin(kantelZ);
  return (v) => {
    const x = v[0] * cy + v[2] * sy;
    const z1 = -v[0] * sy + v[2] * cy;
    const y = v[1] * cx - z1 * sx;
    const z = v[1] * sx + z1 * cx;
    return [x * cz - y * sz, x * sz + y * cz, z];
  };
}

/** Mengt twee `#RRGGBB`-kleuren; `aandeel` is het deel van de tweede kleur (0 tot 1). */
export function mengKleur(a: string, b: string, aandeel: number): string {
  const kanaal = (kleur: string, start: number) =>
    parseInt(kleur.slice(start, start + 2), 16);
  return `#${[1, 3, 5]
    .map((start) =>
      Math.round(kanaal(a, start) * (1 - aandeel) + kanaal(b, start) * aandeel)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;
}

/** De zachtblauwe gloed: merkblauw met wat wit erdoor, net als de gloed in globals.css. */
export const bolGloed = mengKleur(merkKleuren.blauw, merkKleuren.wit, 0.35);

export interface BolDoeken {
  /** De logo-achterkant, zwak door de bol heen. */
  achter: HTMLCanvasElement;
  /** Puntjes, lijnen en knopen. */
  bol: HTMLCanvasElement;
  /** De logo-voorkant, boven de puntjes. */
  voor: HTMLCanvasElement;
}

export interface BolBesturing {
  /** Zet het draaien aan of uit (de knop "Beweging uit"). */
  zetBeweging(aan: boolean): void;
  /** Ruimt alles op: animatie, observers en luisteraars. */
  stop(): void;
}

// Het logo als gloeiend plaatje: één keer getekend, daarna in tegels om de bol gebogen.
const LOGO_B = 1400;
const LOGO_H = Math.round((LOGO_B * logoKader.hoogte) / logoKader.breedte);
/** Ruimte boven en onder het logo voor de gloed. */
const RAND = 90;
/** Ruimte links en rechts: samen de vaste tussenruimte tussen twee logo's. */
const TUSSEN = 110;
/** Tegels rond de bol en over de hoogte van de band. */
const KOLOMMEN = 120;
const RIJEN = 16;
/** Het logo ligt net boven het oppervlak van de bol. */
const SCHIL = 1.03;
/** Afstand van de camera, in stralen: klein getal is sterk perspectief. */
const CAMERA = 4;

function maakLogoBeeld(klaar: (logo: HTMLCanvasElement) => void): () => void {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${logoKader.x} ${logoKader.y} ${logoKader.breedte} ${logoKader.hoogte}" width="${LOGO_B}" height="${LOGO_H}">` +
    logoPaden
      .map(
        ({ d, uitsparing }) =>
          `<path d="${d}" fill="${uitsparing ? merkKleuren.navy : merkKleuren.wit}"/>`,
      )
      .join("") +
    "</svg>";
  const beeld = new Image();
  let afgebroken = false;
  beeld.onload = () => {
    if (afgebroken) return;
    const logo = document.createElement("canvas");
    logo.width = LOGO_B + TUSSEN * 2;
    logo.height = LOGO_H + RAND * 2;
    const c = logo.getContext("2d");
    if (!c) return;
    // Op zwart: dan zijn de tegels dekkend en geven overlappende randen geen
    // naden. Met mix-blend-mode "screen" valt het zwart weg (zie globals.css).
    c.fillStyle = "black";
    c.fillRect(0, 0, logo.width, logo.height);
    const lagen: ReadonlyArray<readonly [string, number]> = [
      [bolGloed, 60],
      [bolGloed, 22],
      [merkKleuren.wit, 4],
    ];
    for (const [kleur, waas] of lagen) {
      c.shadowColor = kleur;
      c.shadowBlur = waas;
      c.drawImage(beeld, TUSSEN, RAND);
    }
    c.shadowBlur = 0;
    c.drawImage(beeld, TUSSEN, RAND);
    klaar(logo);
  };
  beeld.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return () => {
    afgebroken = true;
  };
}

/** Start de bol op drie canvassen en geeft de besturing terug. */
export function startLogoBol(doeken: BolDoeken): BolBesturing {
  const bolCtx = doeken.bol.getContext("2d");
  const achterMisschien = doeken.achter.getContext("2d");
  const voorMisschien = doeken.voor.getContext("2d");
  if (!bolCtx || !achterMisschien || !voorMisschien) {
    return { zetBeweging() {}, stop() {} };
  }
  const ctx: CanvasRenderingContext2D = bolCtx;
  const achterCtx: CanvasRenderingContext2D = achterMisschien;
  const voorCtx: CanvasRenderingContext2D = voorMisschien;

  const model = maakBol();
  const { rondeMs, herhalingen } = bolInstellingen;
  let logo: HTMLCanvasElement | null = null;
  let breedte = 0;
  let hoogte = 0;
  let dpr = 1;
  let hoek = 0;

  function logoTegels(
    c: CanvasRenderingContext2D,
    bron: HTMLCanvasElement,
    draai: (v: Vec) => Vec,
    R: number,
    mx: number,
    my: number,
    achterkant: boolean,
  ) {
    const dLon = (Math.PI * 2) / KOLOMMEN;
    const hoogteBoog = (Math.PI * 2 * bron.height) / (bron.width * herhalingen);
    const dLat = hoogteBoog / RIJEN;
    const per = KOLOMMEN / herhalingen;
    const bronB = bron.width / per;
    const bronH = bron.height / RIJEN;
    for (let i = 0; i < KOLOMMEN; i++) {
      const f = -Math.PI + (i + 0.5) * dLon;
      const sf = Math.sin(f);
      const cf = Math.cos(f);
      for (let j = 0; j < RIJEN; j++) {
        const b = -hoogteBoog / 2 + (j + 0.5) * dLat;
        const sb = Math.sin(b);
        const cb = Math.cos(b);
        const n = draai([cb * sf, sb, cb * cf]);
        // Tegels lopen iets over de rand door; het masker in logoLaag vangt ze zacht op.
        if (achterkant ? n[2] > 0.08 : n[2] < -0.08) continue;
        const px = n[0] * SCHIL;
        const py = n[1] * SCHIL;
        const s = CAMERA / (CAMERA - n[2] * SCHIL);
        // Elke tegel krijgt zijn eigen kanteling: langs de breedte (T) en de hoogte (V) van het oppervlak.
        const bw = dLon * SCHIL * cb * 1.08;
        const bh = dLat * SCHIL * 1.08;
        const T = draai([cf * bw, 0, -sf * bw]);
        const V = draai([-sb * sf * bh, cb * bh, -sb * cf * bh]);
        const k = dpr * R * s;
        c.setTransform(
          T[0] * k,
          T[1] * k,
          V[0] * k,
          V[1] * k,
          dpr * mx + px * k,
          dpr * my + py * k,
        );
        c.drawImage(
          bron,
          (i % per) * bronB,
          j * bronH,
          bronB,
          bronH,
          -0.5,
          -0.5,
          1,
          1,
        );
      }
    }
  }

  /** Eén kant van het logo, met de bolling en de fade opzij als masker. */
  function logoLaag(
    c: CanvasRenderingContext2D,
    draai: (v: Vec) => Vec,
    R: number,
    mx: number,
    my: number,
    achterkant: boolean,
  ) {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    if (!logo) return;
    logoTegels(c, logo, draai, R, mx, my, achterkant);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    // De rand van de bol zoals het perspectief hem laat zien.
    const rand = (R * SCHIL * CAMERA) / Math.sqrt(CAMERA ** 2 - SCHIL ** 2);
    // Bolling: midden vol licht, naar de rand zacht weg. destination-in houdt
    // alleen over wat binnen het verloop valt, dus ook de trapjes van de tegels verdwijnen.
    const bolling = c.createRadialGradient(mx, my, 0, mx, my, rand);
    for (const [stop, sterkte] of [
      [0, 1],
      [0.55, 1],
      [0.8, 0.75],
      [0.93, 0.35],
      [1, 0],
    ] as const) {
      bolling.addColorStop(stop, `rgba(0,0,0,${sterkte})`);
    }
    // Fade opzij: een logo dat wegdraait vervaagt, het volgende komt zacht op.
    const opzij = c.createLinearGradient(mx - rand, 0, mx + rand, 0);
    for (const [stop, sterkte] of [
      [0, 0],
      [0.14, 0.25],
      [0.3, 1],
      [0.7, 1],
      [0.86, 0.25],
      [1, 0],
    ] as const) {
      opzij.addColorStop(stop, `rgba(0,0,0,${sterkte})`);
    }
    c.globalCompositeOperation = "destination-in";
    for (const masker of [bolling, opzij]) {
      c.fillStyle = masker;
      c.fillRect(0, 0, breedte, hoogte);
    }
    c.globalCompositeOperation = "source-over";
  }

  function lijn(
    punten: Vec[],
    naarScherm: (v: Vec) => Vec,
    sterkte: number,
    licht: (z: number) => number,
  ) {
    let vorige: Vec | null = null;
    for (const punt of punten) {
      const p = naarScherm(punt);
      if (vorige) {
        ctx.globalAlpha = sterkte * licht(p[2]);
        ctx.beginPath();
        ctx.moveTo(vorige[0], vorige[1]);
        ctx.lineTo(p[0], p[1]);
        ctx.stroke();
      }
      vorige = p;
    }
  }

  function teken() {
    if (!breedte) return;
    const R = Math.min(breedte, hoogte) * 0.36;
    const mx = breedte / 2;
    const my = hoogte / 2;
    const draai = maakDraaier(hoek);
    const naarScherm = (v: Vec): Vec => {
      const d = draai(v);
      const s = CAMERA / (CAMERA - d[2]);
      return [mx + d[0] * R * s, my + d[1] * R * s, d[2]];
    };
    // Achter de bol zwakker: diepte zonder echte belichting.
    const licht = (z: number) => 0.18 + 0.82 * ((z + 1) / 2) ** 1.4;

    logoLaag(achterCtx, draai, R, mx, my, true);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, breedte, hoogte);
    ctx.strokeStyle = merkKleuren.wit;
    ctx.lineWidth = 0.7;
    for (const boog of model.bogen) lijn(boog, naarScherm, 0.16, licht);
    ctx.lineWidth = 0.8;
    for (const verbinding of model.lijnen)
      lijn(verbinding, naarScherm, 0.5, licht);

    const schaal = R / 180;
    ctx.fillStyle = merkKleuren.wit;
    for (const { p, r } of model.puntjes) {
      const [x, y, z] = naarScherm(p);
      ctx.globalAlpha = 0.9 * licht(z);
      ctx.beginPath();
      ctx.arc(x, y, r * schaal * (0.75 + 0.25 * z), 0, Math.PI * 2);
      ctx.fill();
    }
    for (const knoop of model.knopen) {
      const [x, y, z] = naarScherm(knoop.p);
      const r = knoop.r * schaal * (0.8 + 0.2 * z);
      ctx.globalAlpha = 0.25 * licht(z);
      ctx.fillStyle = bolGloed;
      ctx.beginPath();
      ctx.arc(x, y, r * 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = licht(z);
      ctx.fillStyle = merkKleuren.wit;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    logoLaag(voorCtx, draai, R, mx, my, false);
  }

  const maat = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const vak = doeken.bol.getBoundingClientRect();
    breedte = vak.width;
    hoogte = vak.height;
    for (const doek of [doeken.achter, doeken.bol, doeken.voor]) {
      doek.width = Math.round(breedte * dpr);
      doek.height = Math.round(hoogte * dpr);
    }
    teken();
  };

  // Draaien alleen als het mag (beweging aan, geen prefers-reduced-motion) en
  // als de bol in beeld is: buiten beeld kost hij dan niets.
  const minder = window.matchMedia("(prefers-reduced-motion: reduce)");
  let beweging = true;
  let inBeeld = true;
  let vorige: number | null = null;
  let frame: number | null = null;

  const stap = (tijd: number) => {
    if (vorige !== null) hoek -= ((tijd - vorige) / rondeMs) * Math.PI * 2;
    vorige = tijd;
    teken();
    frame = requestAnimationFrame(stap);
  };
  const pas = () => {
    const draaien = beweging && inBeeld && !minder.matches;
    if (draaien && frame === null) {
      vorige = null;
      frame = requestAnimationFrame(stap);
    } else if (!draaien && frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  };
  const bijMinder = () => {
    // Stil met een heel logo van voren.
    if (minder.matches) hoek = 0;
    pas();
    teken();
  };
  minder.addEventListener("change", bijMinder);

  const formaat = new ResizeObserver(maat);
  formaat.observe(doeken.bol);
  const zicht = new IntersectionObserver(([melding]) => {
    inBeeld = melding?.isIntersecting ?? true;
    pas();
  });
  zicht.observe(doeken.bol);

  const stopLogo = maakLogoBeeld((klaar) => {
    logo = klaar;
    teken();
  });
  pas();

  return {
    zetBeweging(aan) {
      beweging = aan;
      pas();
    },
    stop() {
      beweging = false;
      pas();
      stopLogo();
      formaat.disconnect();
      zicht.disconnect();
      minder.removeEventListener("change", bijMinder);
    },
  };
}
