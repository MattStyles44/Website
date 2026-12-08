import Link from "next/link";

import {
  BerichtPictogram,
  LocatiePictogram,
  MailPictogram,
  TelefoonPictogram,
} from "@/components/pictogrammen";
import { Logo } from "@/components/ui";
import { categorieen } from "@/content/diensten";
import { footermenu } from "@/content/navigatie";
import { categoriePad } from "@/content/paginas";
import { site, vestiging } from "@/content/site";
import { telefoonKlik, whatsappLink } from "@/lib/klikken";

const linkKlassen =
  "inline-flex min-h-11 items-center gap-3 font-medium underline decoration-1 underline-offset-4 hover:decoration-2";

const kopKlassen = "font-display text-xl leading-kop font-bold";

/**
 * Navy voet van elke pagina: slogan, contact, adres, de categorieën en het
 * footermenu. De kopjes zijn labels van de lijsten, geen koppen in de
 * paginastructuur. "Offerte aanvragen" staat in de oproep erboven en in de kop.
 */
export function SiteFooter() {
  return (
    <footer className="op-donker">
      {/* Een merkblauwe lijn scheidt de voet van een navy vlak erboven. */}
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-12 border-t-2 border-blauw py-14 sm:py-20 lg:grid-cols-12 lg:gap-8">
          <div className="flex flex-col items-start gap-6 lg:col-span-3">
            <Link href="/" className="inline-flex rounded-lg">
              <Logo toon="licht" className="h-auto w-44" />
            </Link>
            <p className="max-w-[20ch] font-display text-3xl leading-kop font-bold">
              {site.slogan}
            </p>
          </div>

          <div className="flex flex-col gap-4 lg:col-span-3">
            <p id="voet-contact" className={kopKlassen}>
              Contact
            </p>
            <ul aria-labelledby="voet-contact" className="flex flex-col">
              <li>
                <a
                  href={site.telefoon.link}
                  {...telefoonKlik("footer")}
                  className={linkKlassen}
                >
                  <TelefoonPictogram />
                  <span>
                    <span className="sr-only">Bel </span>
                    {site.telefoon.weergave}
                  </span>
                </a>
              </li>
              <li>
                <a
                  href={whatsappLink("footer")}
                  rel="nofollow"
                  className={linkKlassen}
                >
                  <BerichtPictogram />
                  Stuur een WhatsApp
                </a>
              </li>
              <li>
                <a href={`mailto:${site.email}`} className={linkKlassen}>
                  <MailPictogram />
                  {site.email}
                </a>
              </li>
            </ul>
            {vestiging ? (
              <address className="flex items-start gap-3 not-italic">
                <LocatiePictogram className="mt-0.5" />
                <span>
                  {vestiging.straat}
                  <br />
                  {vestiging.postcode} {vestiging.plaats}
                </span>
              </address>
            ) : null}
            <p className="max-w-[40ch]">
              <span className="font-semibold">Werkgebied:</span> {site.regio}
            </p>
          </div>

          <div className="grid gap-x-6 gap-y-12 sm:grid-cols-[3fr_2fr] lg:col-span-6">
            <nav
              aria-labelledby="voet-diensten"
              className="flex flex-col gap-4"
            >
              <p id="voet-diensten" className={kopKlassen}>
                Diensten
              </p>
              <ul className="flex flex-col">
                {categorieen.map((categorie) => (
                  <li key={categorie.slug}>
                    <Link
                      href={categoriePad(categorie.slug)}
                      className={linkKlassen}
                    >
                      {categorie.naam}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>

            <nav aria-labelledby="voet-menu" className="flex flex-col gap-4">
              <p id="voet-menu" className={kopKlassen}>
                Menu
              </p>
              <ul className="grid grid-cols-2 gap-x-6 sm:grid-cols-1">
                {footermenu.map((item) => (
                  <li key={item.href}>
                    <Link href={item.href} className={linkKlassen}>
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </div>
      </div>
    </footer>
  );
}
