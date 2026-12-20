import Link from "next/link";

import { BereikbaarStatus } from "@/components/bereikbaar-status";
import { DienstenMenu, type MenuCategorie } from "@/components/diensten-menu";
import { KopGedrag } from "@/components/kop-gedrag";
import { BerichtPictogram, TelefoonPictogram } from "@/components/pictogrammen";
import { MenuLink, MobielMenu } from "@/components/site-menu";
import { Knop, Logo } from "@/components/ui";
import { categorieen } from "@/content/diensten";
import { hoofdmenu, navigatieNamen, offerteKnop } from "@/content/navigatie";
import { categoriePad, dienstPad, paginas } from "@/content/paginas";
import { site } from "@/content/site";
import { telefoonKlik, whatsappLink } from "@/lib/klikken";

/** Categorieën en diensten voor het mega-menu: alleen namen en adressen. */
const menuCategorieen: readonly MenuCategorie[] = categorieen.map(
  (categorie) => ({
    naam: categorie.naam,
    href: categoriePad(categorie.slug),
    diensten: categorie.diensten.map((dienst) => ({
      label: dienst.naam,
      href: dienstPad(categorie.slug, dienst.slug),
    })),
  }),
);

const menuLinkKlassen =
  "inline-flex min-h-11 items-center rounded-full px-3 font-semibold whitespace-nowrap text-navy decoration-2 underline-offset-8 hover:text-blauw hover:underline xl:px-4 [&[aria-current]]:text-blauw [&[aria-current]]:underline";

/**
 * Kop van elke pagina, vast bovenaan. Op brede schermen het hoofdmenu met het
 * mega-menu onder "Diensten", het telefoonnummer met de bereikbaarheid,
 * WhatsApp en de offerteknop; op kleine schermen WhatsApp en een menuknop.
 * WhatsApp staat zo op elke pagina in beeld (docs/processen.md).
 *
 * Dit blijft een Server Component. In de browser draaien alleen het
 * scrollgedrag (`kop-gedrag.tsx`), de menu's en de bereikbaarheid.
 */
export function SiteHeader() {
  const [diensten, ...overig] = hoofdmenu;

  return (
    <>
      <a
        href="#inhoud"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-full focus:bg-navy focus:px-5 focus:font-semibold focus:text-wit"
      >
        Naar de inhoud
      </a>
      <KopGedrag>
        <div className="mx-auto flex h-full w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:gap-6 lg:px-8">
          <Link
            href="/"
            className="inline-flex min-h-11 shrink-0 items-center rounded-lg"
          >
            <Logo className="h-auto w-32 origin-left transition-transform duration-200 ease-out group-data-compact:scale-90 motion-reduce:transition-none sm:w-36" />
          </Link>

          <nav
            aria-label={navigatieNamen.hoofdmenu}
            className="hidden lg:block"
          >
            <ul className="flex items-center gap-1">
              {diensten ? (
                <li>
                  <DienstenMenu
                    label={diensten.label}
                    overzicht={paginas.diensten.pad}
                    categorieen={menuCategorieen}
                    offerte={offerteKnop}
                    reactiebelofte={site.reactiebelofte}
                  />
                </li>
              ) : null}
              {overig.map((item) => (
                <li key={item.href}>
                  <MenuLink href={item.href} className={menuLinkKlassen}>
                    {item.label}
                  </MenuLink>
                </li>
              ))}
            </ul>
          </nav>

          <div className="hidden shrink-0 items-center gap-2 lg:flex xl:gap-4">
            <a
              href={site.telefoon.link}
              {...telefoonKlik("kop")}
              className="group/bel flex min-h-11 flex-col justify-center rounded-lg px-2 leading-tight"
            >
              <span className="inline-flex items-center gap-2 font-semibold whitespace-nowrap text-navy decoration-2 underline-offset-4 group-hover/bel:text-blauw group-hover/bel:underline">
                <TelefoonPictogram className="text-blauw" />
                <span className="sr-only">Bel </span>
                {site.telefoon.weergave}
              </span>
              <BereikbaarStatus className="hidden pl-7 text-sm whitespace-nowrap xl:inline-flex" />
            </a>
            <WhatsAppLink />
            <Knop href={offerteKnop.href} className="whitespace-nowrap">
              {offerteKnop.label}
            </Knop>
          </div>

          <div className="flex items-center gap-2 lg:hidden">
            <WhatsAppLink />
            <MobielMenu
              naam={navigatieNamen.hoofdmenuMobiel}
              items={hoofdmenu}
              diensten={menuCategorieen.map(({ naam, href }) => ({
                label: naam,
                href,
              }))}
              offerte={offerteKnop}
              telefoon={site.telefoon}
              whatsapp={whatsappLink("menu")}
            />
          </div>
        </div>
      </KopGedrag>
    </>
  );
}

/** WhatsApp-knop: alleen het pictogram, met een volledige naam. */
function WhatsAppLink() {
  return (
    <a
      href={whatsappLink("kop")}
      rel="nofollow"
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border-2 border-blauw text-blauw transition-colors duration-150 ease-out hover:bg-blauw hover:text-wit motion-reduce:transition-none"
    >
      <BerichtPictogram className="size-5" />
      <span className="sr-only">Stuur een WhatsApp</span>
    </a>
  );
}
