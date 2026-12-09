import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/about", "/docs"],
        disallow: [
          "/api/",
          "/auth/",
          "/projects/",
          "/account",
          "/login",
          "/signup",
          "/reset-password",
          "/setup-password",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
