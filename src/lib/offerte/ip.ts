/**
 * Het IP-adres van de bezoeker, voor de limiet op aanvragen.
 *
 * Alleen de header die de eigen reverse proxy zet (`IP_HEADER`, bijv.
 * `x-real-ip`) is te vertrouwen: die overschrijft wat de bezoeker meestuurt.
 * Zonder ingestelde header (ontwikkeling) is het IP onbekend; dan telt alleen
 * de limiet per e-mailadres. In productie is `IP_HEADER` verplicht (src/env.ts).
 */
import { isIP } from "node:net";

/** Het adres uit de vertrouwde header, of `undefined` als die ontbreekt of ongeldig is. */
export function bezoekerIp(
  koppen: Pick<Headers, "get">,
  headerNaam: string | undefined,
): string | undefined {
  if (headerNaam === undefined) return undefined;
  const waarde = koppen.get(headerNaam)?.trim();
  return waarde !== undefined && isIP(waarde) !== 0 ? waarde : undefined;
}

/**
 * De sleutel voor de limiet. Een IPv6-aansluiting krijgt een heel /64-blok;
 * per volledig adres tellen zou de limiet dus makkelijk omzeilen.
 */
export function limietSleutel(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const [voor = "", na = ""] = ip.toLowerCase().split("::");
  const links = voor === "" ? [] : voor.split(":");
  const rechts = ip.includes("::") ? (na === "" ? [] : na.split(":")) : [];
  const nullen = Array(8 - links.length - rechts.length).fill("0");
  const groepen = ip.includes("::") ? [...links, ...nullen, ...rechts] : links;
  return `${groepen
    .slice(0, 4)
    .map((groep) => groep.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}
