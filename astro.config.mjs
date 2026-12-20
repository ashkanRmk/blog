import { defineConfig } from "astro/config";
import mdx from "@astrojs/mdx";
import node from "@astrojs/node";
import sitemap from "@astrojs/sitemap";
import tailwind from "@astrojs/tailwind";

export default defineConfig({
  site: "https://rahmani.dev",
  output: "server",
  adapter: node({
    mode: "standalone",
  }),
  integrations: [mdx(), sitemap(), tailwind()],
  vite: {
    optimizeDeps: {
      // Only imported from an Astro client <script>, which Vite's dependency
      // scanner misses — without this the dev server serves 504 for it and the
      // whole script silently never runs.
      include: ["canvas-confetti"],
    },
  },
});
