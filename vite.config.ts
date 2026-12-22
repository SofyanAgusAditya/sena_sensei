import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ command }) => {
  const base = command === "build" ? "/sena_sensei/" : "/";

  return {
    base,
    build: {
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            const normalized = id.replace(/\\/g, "/");
            if (
              normalized.includes("/node_modules/react/") ||
              normalized.includes("/node_modules/react-dom/") ||
              normalized.includes("/node_modules/scheduler/")
            ) {
              return "vendor-react";
            }
            if (normalized.includes("/node_modules/lucide-react/")) {
              return "vendor-icons";
            }
            if (normalized.endsWith("/src/data/vocab.json")) {
              return "data-vocab";
            }
            if (normalized.endsWith("/src/data/kanji.json")) {
              return "data-kanji";
            }
            if (normalized.endsWith("/src/data/bunpo.json")) {
              return "data-bunpo";
            }
            if (normalized.endsWith("/src/data/sessions.json")) {
              return "data-sessions";
            }
            if (normalized.endsWith("/src/data/verbs.json")) {
              return "data-verbs";
            }
            return undefined;
          },
        },
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: "prompt",
        includeAssets: [
          "sena-logo.jpg",
          "apple-touch-icon.png",
          "pwa-192x192.png",
          "pwa-512x512.png",
          "mascot/sena-semangat.jpg",
          "mascot/sena-kagum.jpg",
          "mascot/sena-sedih.jpg",
          "mascot/sena-marah.jpg",
          "mascot/sena-bingung.jpg",
          "mascot/sena-tersipu.jpg",
        ],
        manifest: {
          id: base,
          name: "セナ先生 (Sena Sensei)",
          short_name: "セナ先生",
          description:
            "Sena Sensei — Belajar Bahasa Jepang. Aplikasi mobile-first Minna no Nihongo 1 & 2, Kanji, Bunpou, Choukai, dan Dokkai.",
          theme_color: "#00BFA6",
          background_color: "#F8FAFC",
          display: "standalone",
          orientation: "portrait",
          start_url: base,
          scope: base,
          lang: "id",
          icons: [
            {
              src: `${base}pwa-192x192.png`,
              sizes: "192x192",
              type: "image/png",
            },
            {
              src: `${base}pwa-512x512.png`,
              sizes: "512x512",
              type: "image/png",
            },
            {
              src: `${base}pwa-512x512.png`,
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
        workbox: {
          cleanupOutdatedCaches: true,
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ["**/*.{js,css,html,ico,png,svg,jpg,json,woff2}"],
          globIgnores: [
            "**/node_modules/**/*",
            "**/version.json",
            "version.json",
          ],
          runtimeCaching: [
            {
              urlPattern: /\/version\.json(\?.*)?$/i,
              handler: "NetworkOnly",
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: "CacheFirst",
              options: {
                cacheName: "google-fonts-stylesheets",
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: "CacheFirst",
              options: {
                cacheName: "google-fonts-webfonts",
                expiration: {
                  maxEntries: 30,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
      }),
    ],
  };
});
