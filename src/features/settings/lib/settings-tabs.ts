import {
  RiBankCardLine,
  RiBuildingFill,
  RiBuildingLine,
  RiSettings3Fill,
  RiSettings3Line,
  RiTeamFill,
  RiTeamLine,
} from "@remixicon/react";
import type { IconComponent } from "@/lib/icons";

export type SettingsTab = "account" | "company" | "team";

type NavGroup = "you" | "company";

export type SettingsNavEntry =
  | {
      id: SettingsTab;
      label: string;
      group: NavGroup;
      icon: IconComponent;
      activeIcon: IconComponent;
      comingSoon?: never;
    }
  | {
      id: "payment";
      label: string;
      group: NavGroup;
      icon: IconComponent;
      activeIcon?: never;
      comingSoon: true;
    };

export const SETTINGS_NAV: readonly SettingsNavEntry[] = [
  {
    id: "account",
    label: "Account",
    group: "you",
    icon: RiSettings3Line,
    activeIcon: RiSettings3Fill,
  },
  {
    id: "company",
    label: "Company profile",
    group: "company",
    icon: RiBuildingLine,
    activeIcon: RiBuildingFill,
  },
  {
    id: "team",
    label: "Team",
    group: "company",
    icon: RiTeamLine,
    activeIcon: RiTeamFill,
  },
  {
    id: "payment",
    label: "Payment",
    group: "company",
    icon: RiBankCardLine,
    comingSoon: true,
  },
];
