import type { MetadataRoute } from "next";

import { env } from "@/env";
import { maakRobots } from "@/lib/seo/robots";

export default function robots(): MetadataRoute.Robots {
  return maakRobots(env);
}
