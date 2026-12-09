/**
 * Liveness voor de host (Docker, Coolify, load balancer): 200 zolang de app
 * draait. Bewust zonder zakelijke controles, zodat een mislukte mail de site
 * nooit "unhealthy" maakt. Het alarm over aanvragen staat op /api/health/aanvragen.
 */
export function GET(): Response {
  return Response.json(
    { status: "ok" },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
