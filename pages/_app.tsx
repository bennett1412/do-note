import "@/styles/globals.scss";
import type { AppProps } from "next/app";
import {
  HydrationBoundary,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Analytics } from "@vercel/analytics/react";
import Head from "next/head";
import { SessionProvider } from "@/hooks/useSession";
import { toast, Toaster } from "react-hot-toast";

export default function App({ Component, pageProps }: AppProps) {
  useEffect(() => {
    if (
      process.env.NODE_ENV === "production" &&
      typeof window !== "undefined" &&
      "serviceWorker" in navigator
    ) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Ignore SW registration failures (e.g. private browsing restrictions)
      });
    }
  }, []);

  const queryClient = useRef(
    new QueryClient({
      queryCache: new QueryCache({
        onError: (_error, query) => {
          if (typeof query.meta?.errorMessage === "string") {
            toast.error(query.meta.errorMessage, {
              id:
                typeof query.meta?.errorId === "string"
                  ? query.meta.errorId
                  : undefined,
            });
          }
        },
      }),
      defaultOptions: {
        queries: {
          refetchOnWindowFocus: false, // default: true
        },
      },
    })
  );
  const descp =
    "A lightweight note-taking app that aims to combine the best of Google Keep and Notion";
  return (
    <SessionProvider>
      <QueryClientProvider client={queryClient.current}>
        <Head>
          <meta charSet="UTF-8" />
          <meta
            name="viewport"
            content="width=device-width, initial-scale=1, interactive-widget=resizes-content"
          />
          <meta name="msapplication-TileColor" content="#d7dede" />
          <meta
            name="msapplication-TileColor"
            content="var(--color-surface-300)"
            media="(prefers-color-scheme:dark)"
          />
          <meta name="theme-color" content="#d7dede" />
          <meta
            name="theme-color"
            content="var(--color-surface-300)"
            media="(prefers-color-scheme:dark)"
          />

          <meta name="description" content={descp} />
          <meta name="keywords" content="Keywords" />
          {/*twitter meta tags*/}
          <meta name="twitter:card" content="A lightweight note-taking app." />
          <meta name="twitter:url" content="https://do-note.vercel.app/" />
          <meta name="twitter:title" content="PWA App" />
          <meta name="twitter:description" content={descp} />
          <meta
            name="twitter:image"
            content="https://https://do-note.vercel.app/android-chrome-192x192.png"
          />
          <meta name="twitter:creator" content="@MadavanaB" />
        </Head>
        <HydrationBoundary state={pageProps.dehydratedState}>
          <Toaster />
          <Component {...pageProps} />
          <Analytics />
        </HydrationBoundary>
      </QueryClientProvider>
    </SessionProvider>
  );
}
