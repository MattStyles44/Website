import type { ReactNode } from "react";

import { JsonLdScript } from "@/components/json-ld";
import { KlikTeller } from "@/components/klik-teller";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SnelleActies } from "@/components/snelle-acties";
import { vestiging } from "@/content/site";
import { env } from "@/env";
import { organisatieJsonLd, websiteJsonLd } from "@/lib/seo/json-ld";

/**
 * Kop, voet en snelle acties van de openbare site, rond de inhoud. Staat in
 * de layout van de routegroep (site) en in de pagina "niet gevonden"; de
 * beheeromgeving (/beheer) heeft een eigen, kale omlijsting.
 */
export function SiteOmlijsting({ children }: { children: ReactNode }) {
  return (
    <>
      <JsonLdScript
        data={[
          organisatieJsonLd(env.APP_URL, vestiging),
          websiteJsonLd(env.APP_URL),
        ]}
      />
      <SiteHeader />
      <main id="inhoud" className="flex flex-1 flex-col">
        {children}
      </main>
      <SiteFooter />
      <SnelleActies />
      <KlikTeller />
    </>
  );
}
