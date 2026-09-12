import type { Metadata } from "next";
import { Barlow, Barlow_Condensed, Geist_Mono } from "next/font/google";
import "./globals.css";

/**
 * Barlow / Barlow Condensed are the Industry design system's type pair, and the
 * whole dashboard is set in them now rather than only the atlas canvas. The CSS
 * variables keep the names the canvas already used, so its module stylesheet
 * needs no change and the two cannot drift onto different faces.
 */
const barlow = Barlow({
  variable: "--font-atlas-body",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const barlowCondensed = Barlow_Condensed({
  variable: "--font-atlas-heading",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Skills Observatory",
  description: "Africa workforce insights dashboard with real-time job market analytics.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-theme="dark"
      /*
       * The boot script below rewrites `data-theme` before React hydrates, and
       * a reader who chose light therefore hydrates against an <html> whose
       * attribute no longer matches what the server sent. That is the intended
       * behaviour — correcting it after hydration is exactly the dark flash the
       * script exists to prevent — so the warning is suppressed HERE ONLY, on
       * the one element the script touches. It does not extend to any child.
       */
      suppressHydrationWarning
      className={`${barlow.variable} ${barlowCondensed.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        {/*
          Resolves the saved theme onto <html> BEFORE first paint. Without it a
          reader who chose light gets a dark flash on every navigation, because
          the server cannot know the choice and React only corrects it after
          hydration. The key matches lib/theme.ts's THEME_KEY.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem("atlas.theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`,
          }}
        />
      </head>
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
