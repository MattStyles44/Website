"use client";

import { useFormStatus } from "react-dom";

import { Knop, type KnopVariant } from "@/components/ui/knop";

/**
 * De verzendknop van een formulier in /beheer: tijdens het versturen
 * uitgeschakeld, met een andere tekst. Zonder JavaScript gewoon een knop.
 */
export function VerzendKnop({
  children,
  variant = "primair",
}: {
  children: string;
  variant?: KnopVariant;
}) {
  const { pending } = useFormStatus();
  return (
    <Knop
      type="submit"
      variant={variant}
      disabled={pending}
      aria-disabled={pending}
    >
      {pending ? "Bezig…" : children}
    </Knop>
  );
}
