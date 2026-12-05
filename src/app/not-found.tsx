import { NietGevonden } from "@/components/niet-gevonden";
import { SiteOmlijsting } from "@/components/site-omlijsting";

/**
 * Elke onbekende URL. Deze pagina staat direct onder de root layout (buiten
 * de routegroep (site)), dus met de omlijsting van de site erbij.
 */
export default function NotFound() {
  return (
    <SiteOmlijsting>
      <NietGevonden />
    </SiteOmlijsting>
  );
}
