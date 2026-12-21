import { getCategorie } from "@/content/diensten";
import type { Blok, ProjectKaart } from "@/lib/cms";

/** Hoeveel projecten een dienst- of categoriepagina hoogstens toont. */
export const maxProjectenPerPagina = 3;

/** De eerste projecten (hoogstens `max`) die aan `past` voldoen, op volgorde. */
function eerste(
  projecten: readonly ProjectKaart[],
  past: (project: ProjectKaart) => boolean,
  max: number,
): ProjectKaart[] {
  const gekozen: ProjectKaart[] = [];
  for (const project of projecten) {
    if (gekozen.length >= max) break;
    if (past(project)) gekozen.push(project);
  }
  return gekozen;
}

/**
 * De projecten met precies deze dienst (zelfde categorie en slug), in de
 * gegeven volgorde en hoogstens `max`. De invoer blijft ongewijzigd.
 */
export function projectenMetDienst(
  projecten: readonly ProjectKaart[],
  categorie: string,
  dienst: string,
  max: number = maxProjectenPerPagina,
): ProjectKaart[] {
  return eerste(
    projecten,
    (project) =>
      project.diensten.some(
        (gekoppeld) =>
          gekoppeld.categorie === categorie && gekoppeld.slug === dienst,
      ),
    max,
  );
}

/**
 * De projecten met minstens één dienst uit deze categorie, in de gegeven
 * volgorde, elk één keer en hoogstens `max`. De invoer blijft ongewijzigd.
 */
export function projectenInCategorie(
  projecten: readonly ProjectKaart[],
  categorie: string,
  max: number = maxProjectenPerPagina,
): ProjectKaart[] {
  const gezien = new Set<string>();
  return eerste(
    projecten,
    (project) => {
      if (gezien.has(project.slug)) return false;
      if (
        !project.diensten.some((gekoppeld) => gekoppeld.categorie === categorie)
      ) {
        return false;
      }
      gezien.add(project.slug);
      return true;
    },
    max,
  );
}

/**
 * Het aantal woorden in rijke tekst (Portable Text): alleen de tekst in
 * gewone blokken, niet in foto's of andere ingevoegde onderdelen.
 */
export function woordenInTekst(blokken: readonly Blok[]): number {
  let woorden = 0;
  for (const blok of blokken) {
    if (blok._type !== "block" || !Array.isArray(blok.children)) continue;
    for (const kind of blok.children) {
      const tekst =
        typeof kind === "object" && kind !== null && "text" in kind
          ? String(kind.text)
          : "";
      woorden += tekst.split(/\s+/).filter(Boolean).length;
    }
  }
  return woorden;
}

/** Hoeveel woorden eigen tekst een project minstens nodig heeft voor Google. */
export const minWoordenVoorIndex = 80;

/**
 * Of een projectpagina in zoekmachines mag: alleen met genoeg eigen inhoud.
 * Een pagina die dat niet heeft, krijgt noindex en staat niet in de sitemap;
 * zodra er in Sanity genoeg is aangevuld, wordt hij vanzelf vindbaar.
 */
export function isIndexeerbaar(project: ProjectKaart): boolean {
  // De samenvatting telt niet mee: die staat ook op /projecten. Een plaats is
  // geen eis; die helpt lokaal, maar zou goede pagina's buiten Google houden.
  return (
    project.fotos.length > 0 &&
    woordenInTekst(project.tekst) >= minWoordenVoorIndex
  );
}

/**
 * Andere projecten voor onder een projectpagina, hoogstens `max`: eerst die
 * een dienst delen met `huidig`, dan de rest, elk in de gegeven volgorde.
 */
export function andereProjecten(
  projecten: readonly ProjectKaart[],
  huidig: ProjectKaart,
  max: number = maxProjectenPerPagina,
): ProjectKaart[] {
  const sleutels = new Set(
    huidig.diensten.map((dienst) => `${dienst.categorie}/${dienst.slug}`),
  );
  const anderen = projecten.filter((project) => project.slug !== huidig.slug);
  const verwant = anderen.filter((project) =>
    project.diensten.some((dienst) =>
      sleutels.has(`${dienst.categorie}/${dienst.slug}`),
    ),
  );
  const rest = anderen.filter((project) => !verwant.includes(project));
  return [...verwant, ...rest].slice(0, max);
}

/** Wat de offerte-oproep onder een project toont en meegeeft aan het formulier. */
export interface ProjectOfferte {
  /** Ontbreekt als het project geen dienst heeft: dan de algemene kop. */
  titel?: string;
  categorie?: string;
  dienst?: string;
}

/**
 * De offerte-oproep past zich aan de eerste dienst van het project aan: de
 * kop komt uit de categorie ("Ook je bus of auto laten beletteren?") en het
 * formulier krijgt categorie en dienst alvast mee, net als op een dienstpagina.
 */
export function offerteVoorProject(project: ProjectKaart): ProjectOfferte {
  const eersteDienst = project.diensten[0];
  if (!eersteDienst) return {};
  const categorie = getCategorie(eersteDienst.categorie);
  if (!categorie) return {};
  return {
    titel: categorie.offerteVraag,
    categorie: categorie.slug,
    dienst: eersteDienst.slug,
  };
}
