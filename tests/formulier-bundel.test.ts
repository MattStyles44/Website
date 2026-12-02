import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * zod is het grootste deel van de JavaScript op /offerte. Het formulier laadt
 * het pas bij gebruik, via controle-formulier.ts. Deze bestanden komen direct
 * in de bundel en mogen zod daarom niet (ook niet via aanvraag.ts) importeren;
 * alleen types.
 */
const directInDeBundel = [
  "src/components/offerte/offerte-formulier.tsx",
  "src/components/offerte/controle.ts",
  "src/components/offerte/formulier-velden.ts",
  "src/components/offerte/verkleinen.ts",
  "src/lib/offerte/uploads.ts",
  "src/lib/offerte/spam.ts",
];

const bron = (pad: string) =>
  readFileSync(fileURLToPath(new URL(`../${pad}`, import.meta.url)), "utf8");

/** De modules die een bestand importeert, zonder `import type`. */
function waardeImports(code: string): string[] {
  return [...code.matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gm)]
    .filter(
      ([geheel]) => !/^import\s*\{\s*(type\s+\w+\s*,?\s*)+\}/.test(geheel),
    )
    .map(([, module]) => module);
}

describe("JavaScript van het offerteformulier", () => {
  it.each(directInDeBundel)("%s importeert zod niet direct", (pad) => {
    const imports = waardeImports(bron(pad));
    expect(imports).not.toContain("zod");
    expect(imports).not.toContain("@/lib/offerte/aanvraag");
    expect(imports).not.toContain("@/components/offerte/controle-formulier");
  });

  it("laadt de volledige controle pas bij gebruik", () => {
    expect(bron("src/components/offerte/offerte-formulier.tsx")).toContain(
      'import("@/components/offerte/controle-formulier")',
    );
  });
});
