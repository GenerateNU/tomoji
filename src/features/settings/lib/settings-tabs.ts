export type SettingsTab = "profile" | "account" | "company" | "team";

export const SETTINGS_TABS: readonly {
  id: SettingsTab;
  label: string;
  group: "you" | "company";
}[] = [
  { id: "profile", label: "Profile", group: "you" },
  { id: "account", label: "Account", group: "you" },
  { id: "company", label: "Company profile", group: "company" },
  { id: "team", label: "Workspace members", group: "company" },
];
