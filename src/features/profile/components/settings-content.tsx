"use client";

import { RequireAccount } from "@/features/users/components/require-account";
import { useMe } from "@/features/users/hooks/use-me";
import { CreatorSettings } from "./creator-settings";
import { OperatorSettings } from "./operator-settings";
import { SettingsSkeleton } from "./settings-skeleton";

/**
 * Settings serves creators and operators, which `RequireAccount` cannot express
 * on its own. The account is read here to pick the page; `RequireAccount` still
 * owns the signed-out, unsynced and wrong-account states, and reads the same
 * cached account rather than a second one.
 */
export function SettingsContent() {
  const me = useMe();
  const operator = me != null && me.synced && me.role === "operator" ? me : null;

  if (operator !== null) {
    return (
      <RequireAccount
        role="operator"
        next="/settings"
        wrongRole="These settings are for operator accounts."
        unsynced="We’re finishing setting up your account. Your settings will appear here shortly."
      >
        <OperatorSettings me={operator} />
      </RequireAccount>
    );
  }

  return (
    <RequireAccount
      role="creator"
      next="/settings"
      wrongRole="Profile settings are currently available for creator accounts."
      fallback={<SettingsSkeleton />}
      unsynced="We’re finishing setting up your account. Your settings will appear here shortly."
    >
      <CreatorSettings />
    </RequireAccount>
  );
}
