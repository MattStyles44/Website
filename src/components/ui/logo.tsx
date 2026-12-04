import Image from "next/image";

const bestanden = {
  donker: "/brand/signup-logo.svg",
  licht: "/brand/signup-logo-wit.svg",
} as const;

export interface LogoProps {
  /** `donker` is het logo in kleur, `licht` het witte logo voor navy vlakken. */
  toon?: keyof typeof bestanden;
  /** Bepaalt de breedte; standaard 10rem. */
  className?: string;
  /**
   * Wanneer het logo laadt. Standaard meteen (`eager`) voor het logo in kleur:
   * dat staat in de kop, boven de vouw. Het witte logo staat in de footer en
   * laadt pas als het in beeld komt (`lazy`).
   */
  laden?: "eager" | "lazy";
}

/** Het logo uit public/brand/. SVG, dus zonder optimalisatie van next/image. */
export function Logo({ toon = "donker", className, laden }: LogoProps) {
  return (
    <Image
      src={bestanden[toon]}
      alt="SignUp Reclame"
      width={147}
      height={38}
      unoptimized
      loading={laden ?? (toon === "donker" ? "eager" : "lazy")}
      className={className ?? "h-auto w-40"}
    />
  );
}
