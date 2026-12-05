import type { ReactNode } from "react";

import { SiteOmlijsting } from "@/components/site-omlijsting";

/** De openbare site: alle pagina's behalve de beheeromgeving. */
export default function SiteLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return <SiteOmlijsting>{children}</SiteOmlijsting>;
}
