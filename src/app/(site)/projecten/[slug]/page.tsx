import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { JsonLdScript } from "@/components/json-ld";
import { OfferteCta } from "@/components/offerte-cta";
import { Intro, PaginaKop, SectieKop } from "@/components/pagina-kop";
import { ProjectGegevens, UitgelichteProjecten } from "@/components/project";
import { RijkeTekst } from "@/components/rijke-tekst";
import { Fotogalerij } from "@/components/sanity-foto";
import { Sectie } from "@/components/ui";
import {
  dienstPad,
  paginas,
  projectMetadata,
  projectPad,
} from "@/content/paginas";
import { env } from "@/env";
import { haalProject, haalProjecten } from "@/lib/cms";
import { andereProjecten, offerteVoorProject } from "@/lib/projecten";
import { kruimelpadJsonLd } from "@/lib/seo/json-ld";

interface ProjectPageProps {
  params: Promise<{ slug: string }>;
}

// Zie de toelichting bij de categoriepagina: vooraf gebouwd, mag blokkeren.
export const instant = false;

/**
 * Met Cache Components moet hier minstens één webadres uit komen. Zonder
 * Sanity (CI, lokale builds) zijn er geen projecten; dan dit adres, dat
 * een 404 geeft.
 */
const geenProjectSlug = "geen-projecten";

export async function generateStaticParams() {
  const projecten = await haalProjecten();
  if (projecten.length === 0) return [{ slug: geenProjectSlug }];
  return projecten.map((project) => ({ slug: project.slug }));
}

export async function generateMetadata({
  params,
}: ProjectPageProps): Promise<Metadata> {
  const { slug } = await params;
  const project = await haalProject(slug);
  return project ? projectMetadata(project) : {};
}

export default async function ProjectPage({ params }: ProjectPageProps) {
  const { slug } = await params;
  const projecten = await haalProjecten();
  const project = projecten.find((kandidaat) => kandidaat.slug === slug);
  if (!project) notFound();

  const pad = projectPad(project.slug);
  const kruimels = [
    { label: "Home", href: "/" },
    { label: paginas.projecten.titel, href: paginas.projecten.pad },
    { label: project.titel },
  ];
  // Voor, na en de rest: dezelfde volgorde als op /projecten.
  const fotos = project.voorFoto
    ? [project.voorFoto, ...project.fotos]
    : project.fotos;
  const meer = andereProjecten(projecten, project);
  const offerte = offerteVoorProject(project);

  return (
    <>
      <JsonLdScript data={kruimelpadJsonLd(kruimels, pad, env.APP_URL)} />
      <PaginaKop titel={project.titel} kruimels={kruimels}>
        <ProjectGegevens project={project} />
        <Intro>{project.samenvatting}</Intro>
      </PaginaKop>

      {fotos.length > 0 || project.tekst.length > 0 ? (
        <Sectie>
          <div className="grid gap-12 lg:grid-cols-12 lg:gap-8">
            {fotos.length > 0 ? (
              <div
                className={
                  project.tekst.length > 0 ? "lg:col-span-7" : "lg:col-span-12"
                }
              >
                <Fotogalerij fotos={fotos} />
                <p className="mt-3 text-sm text-inkt-zacht">
                  {fotos.length > 1
                    ? "Klik op een foto om hem groot te bekijken."
                    : "Klik op de foto om hem groot te bekijken."}
                </p>
              </div>
            ) : null}
            <div className="flex flex-col gap-8 lg:col-span-5">
              <RijkeTekst value={project.tekst} />
              {project.diensten.length > 0 ? (
                <div className="flex flex-col gap-3">
                  <h2 className="text-2xl leading-kop">Uitgevoerde diensten</h2>
                  <ul className="flex flex-wrap gap-2">
                    {project.diensten.map((dienst) => (
                      <li key={`${dienst.categorie}/${dienst.slug}`}>
                        <Link
                          href={dienstPad(dienst.categorie, dienst.slug)}
                          className="inline-flex min-h-11 items-center rounded-full border-2 border-vlak px-4 text-sm font-semibold text-blauw underline decoration-1 underline-offset-4 transition-colors duration-150 ease-out hover:border-blauw hover:decoration-2 motion-reduce:transition-none"
                        >
                          {dienst.naam}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>
        </Sectie>
      ) : null}

      {meer.length > 0 ? (
        <Sectie toon="vlak" aria-labelledby="meer-kop">
          <SectieKop id="meer-kop" titel="Meer projecten" />
          <UitgelichteProjecten projecten={meer} />
        </Sectie>
      ) : null}

      <OfferteCta
        titel={offerte.titel}
        categorie={offerte.categorie}
        dienst={offerte.dienst}
      />
    </>
  );
}
