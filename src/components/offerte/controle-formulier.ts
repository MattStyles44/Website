/**
 * De volledige controle van het formulier, met het zod-schema van de server.
 * Apart van controle.ts, zodat het formulier dit pas laadt als iemand het
 * gebruikt (zie `laadControle` in offerte-formulier.tsx): zod is het grootste
 * deel van de JavaScript op /offerte.
 */
import {
  controleerBestanden,
  isLeegBestandsveld,
  type GekozenBestand,
} from "@/components/offerte/controle";
import {
  parseAanvraag,
  type Fouten,
  type Velden,
} from "@/lib/offerte/aanvraag";
import { isSpam } from "@/lib/offerte/spam";

/**
 * Controleert het formulier zoals de server dat doet. Geeft de fouten per
 * veld, of `undefined` als alles klopt. Een ingevuld honeypotveld laat de
 * controle aan de server over.
 */
export function controleerFormulier(
  formData: FormData,
  nu: Date,
): Fouten | undefined {
  const velden: Velden = {};
  const bestanden: GekozenBestand[] = [];
  for (const [naam, waarde] of formData.entries()) {
    if (typeof waarde === "string") {
      // Bij dubbele namen telt de eerste waarde, net als op de server.
      if (!Object.hasOwn(velden, naam)) velden[naam] = waarde;
    } else if (naam === "bestanden" && !isLeegBestandsveld(waarde)) {
      bestanden.push(waarde);
    }
  }
  if (isSpam(velden)) return undefined;

  const aanvraag = parseAanvraag(velden, { nu });
  const fouten: Fouten = aanvraag.ok ? {} : { ...aanvraag.fouten };
  const bestandFout = controleerBestanden(bestanden);
  if (bestandFout !== undefined) fouten.bestanden = bestandFout;
  return Object.keys(fouten).length > 0 ? fouten : undefined;
}
