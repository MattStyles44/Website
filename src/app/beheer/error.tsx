"use client";

import { useEffect } from "react";

import { Knop } from "@/components/ui/knop";

/** Een onverwachte fout in /beheer: geen details, wel opnieuw proberen. */
export default function BeheerFout({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-14 sm:px-6">
      <h1 className="text-4xl leading-kop tracking-tight">Er ging iets mis</h1>
      <p>Probeer het opnieuw. Lukt het niet, log dan opnieuw in.</p>
      <div className="flex flex-wrap gap-3">
        <Knop onClick={() => retry()}>Opnieuw proberen</Knop>
        <Knop href="/beheer/inloggen" variant="secundair">
          Naar inloggen
        </Knop>
      </div>
    </div>
  );
}
