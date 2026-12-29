import { Home, Images, ScrollText, Settings, UsersRound } from "lucide-react";

export const NAV_ITEMS = [
  { href: "/home", label: "Home", icon: Home },
  { href: "/stories", label: "Stories", icon: ScrollText },
  { href: "/characters", label: "Characters", icon: UsersRound },
  { href: "/assets", label: "Assets", icon: Images },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

/** Settings lives in the top bar on mobile. */
export const MOBILE_HIDDEN = new Set<string>(["/settings"]);
