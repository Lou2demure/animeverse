import type { Metadata, Viewport } from "next";
import { Dancing_Script, Shippori_Mincho, Zen_Kaku_Gothic_New } from "next/font/google";
import { cookies } from "next/headers";
import { decodePrefs, PREFS_COOKIE } from "@/lib/config/ui-prefs";
import "./globals.css";

const display = Shippori_Mincho({
  variable: "--font-shippori",
  weight: ["500", "600", "700"],
  subsets: ["latin"],
  display: "swap",
});

const sans = Zen_Kaku_Gothic_New({
  variable: "--font-zen",
  weight: ["400", "500", "700"],
  subsets: ["latin"],
  display: "swap",
});

/** Nameplates in the visual novel dialogue box. */
const script = Dancing_Script({
  variable: "--font-dancing",
  weight: ["600", "700"],
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Animeverse — your own anime story", template: "%s · Animeverse" },
  description:
    "Create your own characters, write your own scenarios and dialogue, and turn your scripts into playable anime-style visual novels.",
};

export const viewport: Viewport = {
  themeColor: "#0b0a1a",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const prefs = decodePrefs((await cookies()).get(PREFS_COOKIE)?.value);
  return (
    <html
      lang="en"
      data-theme={prefs.theme}
      data-reduce-motion={prefs.reduceMotion}
      className={`${display.variable} ${sans.variable} ${script.variable}`}
    >
      <body className="bg-bg text-ink antialiased">{children}</body>
    </html>
  );
}
