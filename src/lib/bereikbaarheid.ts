import { weekdagen, type Weekdag } from "@/content/site";

/**
 * Of SignUp nu bereikbaar is, berekend uit de openingstijden in
 * `src/content/site.ts`. Zonder React en zonder klok, zodat het los te
 * testen is: de tijd komt altijd van buiten.
 */

export interface Openingsblok {
  dagen: readonly Weekdag[];
  /** "09:00" */
  open: string;
  /** "16:00" */
  dicht: string;
}

export type Bereikbaarheid =
  | { open: true; tot: string }
  | {
      open: false;
      /** "vandaag", "morgen" of de naam van de dag, zoals "maandag". */
      wanneer: "vandaag" | "morgen" | Weekdag;
      om: string;
    };

/** De tijdzone van de werkplaats, los van waar de bezoeker is. */
export const tijdzone = "Europe/Amsterdam";

const dagNotatie = new Intl.DateTimeFormat("en-US", {
  timeZone: tijdzone,
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const engelseDagen = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Dag (0 = maandag) en minuut van de dag in Amsterdam. */
function lokaleTijd(nu: Date): { dag: number; minuut: number } {
  let dag = 0;
  let uur = 0;
  let minuut = 0;
  for (const deel of dagNotatie.formatToParts(nu)) {
    if (deel.type === "weekday") dag = engelseDagen.indexOf(deel.value);
    if (deel.type === "hour") uur = Number(deel.value);
    if (deel.type === "minute") minuut = Number(deel.value);
  }
  return { dag, minuut: uur * 60 + minuut };
}

/** "09:00" als minuten na middernacht. */
function minuten(tijd: string): number {
  const [uur = 0, minuut = 0] = tijd.split(":").map(Number);
  return uur * 60 + minuut;
}

/**
 * Bereikbaar tussen `open` (inclusief) en `dicht` (exclusief). Gesloten:
 * het eerstvolgende moment van openen, vandaag, morgen of later in de week.
 * Geeft `undefined` als er helemaal geen openingstijden zijn.
 */
export function bereikbaarheid(
  nu: Date,
  blokken: readonly Openingsblok[],
): Bereikbaarheid | undefined {
  const { dag, minuut } = lokaleTijd(nu);

  for (const blok of blokken) {
    const vandaag = weekdagen[dag];
    if (vandaag === undefined || !blok.dagen.includes(vandaag)) continue;
    if (minuut >= minuten(blok.open) && minuut < minuten(blok.dicht)) {
      return { open: true, tot: blok.dicht };
    }
  }

  // Zoek vanaf vandaag (later op de dag) tot en met dezelfde dag volgende week.
  for (let verder = 0; verder <= 7; verder++) {
    const weekdag = weekdagen[(dag + verder) % 7];
    if (weekdag === undefined) continue;
    const opens = blokken
      .filter((blok) => blok.dagen.includes(weekdag))
      .map((blok) => blok.open)
      .filter((open) => verder > 0 || minuten(open) > minuut)
      .sort((a, b) => minuten(a) - minuten(b));
    const om = opens[0];
    if (om === undefined) continue;
    const wanneer =
      verder === 0 ? "vandaag" : verder === 1 ? "morgen" : weekdag;
    return { open: false, wanneer, om };
  }
  return undefined;
}

/** "Nu bereikbaar, tot 16:00" of "Weer bereikbaar maandag om 09:00". */
export function bereikbaarheidTekst(status: Bereikbaarheid): string {
  if (status.open) return `Nu bereikbaar, tot ${status.tot}`;
  return `Weer bereikbaar ${status.wanneer} om ${status.om}`;
}
