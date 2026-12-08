import { BeheerPagina } from "@/components/beheer/omlijsting";
import { Knop } from "@/components/ui";
import { beheerPaden } from "@/lib/beheer/paden";

/** Een aanvraag die niet bestaat (meer), of een ongeldig nummer. */
export default function AanvraagNietGevonden() {
  return (
    <BeheerPagina
      titel="Aanvraag niet gevonden"
      intro="Deze aanvraag bestaat niet (meer). Na 12 maanden worden aanvragen automatisch verwijderd."
    >
      <div>
        <Knop href={beheerPaden.aanvragen} variant="secundair">
          Naar de aanvragen
        </Knop>
      </div>
    </BeheerPagina>
  );
}
