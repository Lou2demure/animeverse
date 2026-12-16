import { Compass, Home, Images, LibraryBig, ScrollText, Settings, UsersRound } from "lucide-react";

export const NAV_ITEMS = [
  { href: "/home", label: "Home", icon: Home },
  { href: "/stories", label: "Stories", icon: ScrollText },
  { href: "/characters", label: "Characters", icon: UsersRound },
  { href: "/scenarios", label: "Scenarios", icon: LibraryBig },
  { href: "/assets", label: "Assets", icon: Images },
  { href: "/explore", label: "Explore", icon: Compass },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

/** Settings lives in the top bar on mobile. */
export const MOBILE_HIDDEN = new Set<string>(["/settings"]);
