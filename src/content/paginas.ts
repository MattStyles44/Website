import type { Metadata } from "next";

import {
  alleDiensten,
  categorieen,
  getCategorie,
  getDienst,
  type Categorie,
} from "@/content/diensten";
import { site, werkgebied } from "@/content/site";
import type { ProjectKaart } from "@/lib/cms";
import { isIndexeerbaar } from "@/lib/projecten";
import { standaardDeelafbeelding } from "@/lib/seo/standaard-deelafbeelding";

/**
 * Alle vaste pagina's van de site. Eén bron voor metadata, sitemap,
 * navigatie en de controle van redirects.
 */
export interface Pagina {
  pad: string;
  /** De naam van de pagina in beeld: kop, menu en kruimelpad. */
  titel: string;
  /**
   * De kern van de titel in Google, met de zoekintentie (waar zoekt iemand
   * op?). Zonder zoektitel geldt de titel. Zie `zoekTitel`.
   */
  zoektitel?: string;
  omschrijving: string;
}

/** Langere titels kort Google af. */
export const maxTitelLengte = 60;

/**
 * De titel voor zoekmachines: de kern met " | SignUp Reclame" erachter, als
 * dat binnen 60 tekens past. Anders alleen de kern; de zoekwoorden gaan voor.
 */
export function zoekTitel(kern: string): string {
  const metMerk = `${kern} | ${site.naam}`;
  return metMerk.length <= maxTitelLengte ? metMerk : kern;
}

export const paginas = {
  home: {
    pad: "/",
    titel: `Belettering en reclame in Groningen | ${site.naam}`,
    omschrijving: `Autobelettering, gevelreclame en raamfolie in Groningen en Noord-Nederland. A-merk folie, ${site.ervaring} vakmanschap. Vraag vrijblijvend een offerte aan.`,
  },
  diensten: {
    pad: "/diensten",
    titel: "Diensten",
    zoektitel: "Autobelettering, gevelreclame en raamfolie in Groningen",
    omschrijving:
      "Alle diensten van SignUp Reclame: van autobelettering en carwrapping tot gevelreclame, raamfolie en interieurdecoratie. Alles op maat.",
  },
  projecten: {
    pad: "/projecten",
    titel: "Projecten",
    zoektitel: "Projecten: belettering en gevelreclame in Groningen",
    omschrijving:
      "Projecten van SignUp Reclame: voertuigbelettering, carwraps, gevelreclame en interieur in Groningen en Noord-Nederland.",
  },
  overOns: {
    pad: "/over-ons",
    titel: "Over ons",
    zoektitel: `Over ons: ${site.ervaring} signing in Groningen`,
    omschrijving:
      "SignUp Reclame: al 25 jaar specialist in signing en visuele communicatie in Groningen. Korte lijnen, eerlijk advies en A-merk materialen.",
  },
  contact: {
    pad: "/contact",
    titel: "Contact",
    zoektitel: "Contact: bel, mail of WhatsApp",
    omschrijving: `Neem contact op met SignUp Reclame via WhatsApp, telefoon of e-mail. ${site.reactiebelofte}.`,
  },
  offerte: {
    pad: "/offerte",
    titel: "Offerte aanvragen",
    zoektitel: "Offerte aanvragen: belettering en reclame",
    omschrijving: `Vraag een vrijblijvende offerte op maat aan of plan een meet- of adviesafspraak. ${site.reactiebelofte}.`,
  },
  privacy: {
    pad: "/privacy",
    titel: "Privacyverklaring",
    omschrijving:
      "Hoe SignUp Reclame omgaat met de gegevens die je via deze website verstuurt.",
  },
} as const satisfies Record<string, Pagina>;

export const vastePaginas: readonly Pagina[] = Object.values(paginas);

export function categoriePad(categorieSlug: string): string {
  return `${paginas.diensten.pad}/${categorieSlug}`;
}

export function dienstPad(categorieSlug: string, dienstSlug: string): string {
  return `${categoriePad(categorieSlug)}/${dienstSlug}`;
}

/** Alle paden die de site bedient: vaste pagina's, categorieën en diensten. */
export function allePaden(): string[] {
  return [
    ...vastePaginas.map((pagina) => pagina.pad),
    ...categorieen.map((categorie) => categoriePad(categorie.slug)),
    ...alleDiensten().map(({ categorie, dienst }) =>
      dienstPad(categorie.slug, dienst.slug),
    ),
  ];
}

/**
 * Vaste Open Graph-velden. Next.js voegt `openGraph` niet samen met die van de
 * layout maar vervangt het, dus elke pagina neemt deze velden zelf over.
 */
export const basisOpenGraph = {
  locale: "nl_NL",
  siteName: site.naam,
  type: "website",
} as const;

/** Open Graph voor delen op sociale media en in chat-apps. */
function openGraph(titel: string, omschrijving: string, pad: string) {
  return {
    ...basisOpenGraph,
    title: titel,
    description: omschrijving,
    url: pad,
  };
}

/** Metadata voor een vaste pagina, met canonical URL. */
export function paginaMetadata(pagina: Pagina): Metadata {
  // De homepage heeft al een volledige titel; de andere krijgen er de naam bij.
  // Absoluut, zodat het sjabloon uit de root layout er niets meer aan plakt.
  const titel =
    pagina.pad === "/"
      ? pagina.titel
      : zoekTitel(pagina.zoektitel ?? pagina.titel);
  return {
    title: { absolute: titel },
    description: pagina.omschrijving,
    alternates: { canonical: pagina.pad },
    openGraph: {
      ...openGraph(titel, pagina.omschrijving, pagina.pad),
      // Eigen `openGraph` vervangt ook de afbeelding van app/opengraph-image.tsx,
      // ook bij de homepage: die staat in (site)/, een map dieper dan de
      // afbeelding. Daarom verwijst elke vaste pagina er zelf naar.
      images: [standaardDeelafbeelding],
    },
  };
}

/** "a, b en c" */
function opsomming(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} en ${items[items.length - 1]}`;
}

/** Eerste letter klein, behalve bij afkortingen en cijfers ("DTP", "3D-..."). */
function kleineBeginletter(naam: string): string {
  if (/^(\d|[A-Z]{2})/.test(naam)) return naam;
  return naam.charAt(0).toLowerCase() + naam.slice(1);
}

/** Waar SignUp werkt, als korte zin voor categoriepagina's (docs/brief.md). */
export const werkgebiedZin = `We werken in ${opsomming(werkgebied)}.`;

/** Korte samenvatting van een categorie, opgebouwd uit de namen van haar diensten. */
export function categorieSamenvatting(categorie: Categorie): string {
  return opsomming(
    categorie.diensten.map((dienst) => kleineBeginletter(dienst.naam)),
  );
}

/** Metadata voor een categoriepagina. Leeg als de categorie niet bestaat. */
export function categorieMetadata(categorieSlug: string): Metadata {
  const categorie = getCategorie(categorieSlug);
  if (!categorie) return {};

  const samenvatting = categorieSamenvatting(categorie);
  const titel = zoekTitel(`${categorie.naam} in Groningen`);
  // Het werkgebied vooraan: zoekmachines tonen ongeveer de eerste 160 tekens.
  const omschrijving = `${categorie.naam} in ${opsomming(werkgebied)}: ${samenvatting}, op maat gemaakt door ${site.naam}. Vraag een vrijblijvende offerte aan.`;
  const pad = categoriePad(categorie.slug);
  return {
    title: { absolute: titel },
    description: omschrijving,
    alternates: { canonical: pad },
    openGraph: openGraph(titel, omschrijving, pad),
  };
}

/** Metadata voor een dienstpagina. Leeg als de combinatie niet bestaat. */
export function dienstMetadata(
  categorieSlug: string,
  dienstSlug: string,
): Metadata {
  const dienst = getDienst(categorieSlug, dienstSlug);
  if (!dienst) return {};

  const titel = zoekTitel(`${dienst.naam} in Groningen`);
  const omschrijving = `${dienst.omschrijving} Vraag een vrijblijvende offerte aan bij ${site.naam}.`;
  const pad = dienstPad(categorieSlug, dienst.slug);
  return {
    title: { absolute: titel },
    description: omschrijving,
    alternates: { canonical: pad },
    openGraph: openGraph(titel, omschrijving, pad),
  };
}

/** Het webadres van een project, zoals /projecten/dechromen-tesla. */
export function projectPad(slug: string): string {
  return `${paginas.projecten.pad}/${slug}`;
}

/**
 * Metadata voor een projectpagina. De eerste foto is de deelafbeelding. Een
 * project met te weinig eigen inhoud krijgt noindex (zie isIndexeerbaar); de
 * links erop blijven wel gevolgd.
 */
export function projectMetadata(project: ProjectKaart): Metadata {
  const titel = zoekTitel(
    project.plaats ? `${project.titel} in ${project.plaats}` : project.titel,
  );
  const pad = projectPad(project.slug);
  const foto = project.fotos[0];
  return {
    title: { absolute: titel },
    description: project.samenvatting,
    alternates: { canonical: pad },
    openGraph: {
      ...openGraph(titel, project.samenvatting, pad),
      images: [
        foto
          ? {
              url: foto.url,
              alt: foto.alt,
              width: foto.breedte,
              height: foto.hoogte,
            }
          : standaardDeelafbeelding,
      ],
    },
    ...(isIndexeerbaar(project)
      ? {}
      : { robots: { index: false, follow: true } }),
  };
}
