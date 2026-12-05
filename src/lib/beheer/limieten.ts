/**
 * Eigen limieten op inloggen, codes en herstelmails, bovenop die van
 * Supabase. Nodig omdat alle verzoeken aan Supabase Auth via deze server
 * lopen: Supabase ziet dan één IP-adres (de server) voor iedereen, en kan dus
 * niet zelf per bezoeker begrenzen. Deze limieten tellen per IP (IPv6 per
 * /64) en per e-mailadres of gebruiker, in het geheugen van het ene
 * serverproces (zoals bij het offerteformulier).
 */
import { limietSleutel } from "@/lib/offerte/ip";
import { maakRateLimiter } from "@/lib/offerte/spam";

const kwartier = 15 * 60_000;
const uur = 60 * 60_000;

/** Een limiet per IP-adres en een per e-mailadres of gebruiker. */
export function maakDubbeleLimiet(opties: {
  perIp: { max: number; vensterMs: number };
  perSleutel: { max: number; vensterMs: number };
}) {
  const perIp = maakRateLimiter(opties.perIp);
  const perSleutel = maakRateLimiter(opties.perSleutel);
  return {
    /**
     * Of dit verzoek door mag. Zonder bekend IP (geen IP_HEADER, in
     * ontwikkeling) telt alleen de tweede limiet. Beide tellen altijd mee,
     * zodat wisselen van e-mailadres of van IP de limiet niet omzeilt.
     */
    magDoor(
      invoer: { ip: string | undefined; sleutel: string },
      nu: number,
    ): boolean {
      const ipOk =
        invoer.ip === undefined || perIp.magDoor(limietSleutel(invoer.ip), nu);
      const sleutelOk = perSleutel.magDoor(
        invoer.sleutel.trim().toLowerCase(),
        nu,
      );
      return ipOk && sleutelOk;
    },
  };
}

/** Inloggen: 20 pogingen per kwartier per IP, 5 per e-mailadres. */
export const inlogLimiet = maakDubbeleLimiet({
  perIp: { max: 20, vensterMs: kwartier },
  perSleutel: { max: 5, vensterMs: kwartier },
});

/** Codes uit de code-app: 20 per kwartier per IP, 5 per gebruiker. */
export const codeLimiet = maakDubbeleLimiet({
  perIp: { max: 20, vensterMs: kwartier },
  perSleutel: { max: 5, vensterMs: kwartier },
});

/** Herstelmails: 5 per uur per IP, 3 per e-mailadres. */
export const herstelLimiet = maakDubbeleLimiet({
  perIp: { max: 5, vensterMs: uur },
  perSleutel: { max: 3, vensterMs: uur },
});
