import Link from "next/link";
import type { AnchorHTMLAttributes } from "react";

import { isTellerLink } from "@/lib/klikken";

export type MerkLinkProps = Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "href"
> & { href: string };

/**
 * Een link die zelf kiest hoe hij rendert: een pad op de site (`/…`) wordt een
 * `next/link`, elk ander adres een gewone `<a>` met `rel="noopener noreferrer"`.
 * Een link naar de klikteller (WhatsApp) is een gewone `<a>` met `nofollow`:
 * die mag de router niet vooraf ophalen (src/lib/klikken.ts).
 */
export function MerkLink({ href, rel, children, ...rest }: MerkLinkProps) {
  if (isTellerLink(href)) {
    return (
      <a href={href} rel={rel ?? "nofollow"} {...rest}>
        {children}
      </a>
    );
  }
  if (isInterneLink(href)) {
    return (
      <Link href={href} rel={rel} {...rest}>
        {children}
      </Link>
    );
  }
  return (
    <a href={href} rel={veiligeRel(rel)} {...rest}>
      {children}
    </a>
  );
}

/** Een pad op de eigen site: begint met één `/`, niet met `//` of `/\`. */
export function isInterneLink(href: string): boolean {
  return /^\/(?![/\\])/.test(href);
}

/** Voegt `noopener noreferrer` toe aan een eventueel meegegeven `rel`. */
function veiligeRel(rel: string | undefined): string {
  const waarden = new Set((rel ?? "").split(/\s+/).filter(Boolean));
  waarden.add("noopener");
  waarden.add("noreferrer");
  return [...waarden].join(" ");
}
