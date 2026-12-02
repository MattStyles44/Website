/**
 * Start iets zwaars (zoals het tekenwerk van de logo-bol) pas als een element
 * bijna in beeld komt, en ruimt alles op als het component verdwijnt. De
 * waarnemer is mee te geven, zodat dit zonder browser te testen is.
 */

export interface ZichtWaarnemer {
  observe(element: Element): void;
  disconnect(): void;
}

export type MaakWaarnemer = (
  melding: (zichtbaar: boolean) => void,
  opties: { rootMargin: string },
) => ZichtWaarnemer;

/** De echte waarnemer van de browser. */
export const browserWaarnemer: MaakWaarnemer = (melding, opties) =>
  new IntersectionObserver(
    ([item]) => melding(item?.isIntersecting ?? false),
    opties,
  );

/**
 * Wacht tot `element` binnen `marge` van het beeld komt, start dan één keer,
 * en geeft een opruimfunctie terug. Is er intussen al opgeruimd, dan wordt
 * wat net gestart is direct weer gestopt.
 */
export function laadInBeeld<T extends { stop(): void }>(opties: {
  element: Element;
  marge: string;
  start: () => Promise<T | undefined>;
  maakWaarnemer?: MaakWaarnemer;
}): () => void {
  const maak = opties.maakWaarnemer ?? browserWaarnemer;
  let opgeruimd = false;
  let actief: T | undefined;

  const waarnemer = maak(
    (zichtbaar) => {
      if (!zichtbaar) return;
      waarnemer.disconnect();
      void opties.start().then((gestart) => {
        if (opgeruimd) gestart?.stop();
        else actief = gestart;
      });
    },
    { rootMargin: opties.marge },
  );
  waarnemer.observe(opties.element);

  return () => {
    opgeruimd = true;
    waarnemer.disconnect();
    actief?.stop();
  };
}
