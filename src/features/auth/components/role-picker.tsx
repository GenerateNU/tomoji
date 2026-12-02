import Image from "next/image";
import Link from "next/link";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { withNext } from "../lib/access";
import type { AccountType } from "../lib/rules";

const CHOICES: { value: AccountType; label: string; image: string }[] = [
  { value: "creator", label: "I'm a creator", image: "/onboarding/role-creator.png" },
  { value: "company", label: "I'm hiring creators", image: "/onboarding/role-company.png" },
];

function signUpHref(role: AccountType, next: string): string {
  const params = new URLSearchParams({ role });
  if (next !== "/") params.set("next", next);
  return `/signup?${params.toString()}`;
}

/** The first signup screen: which kind of account this will be. */
export function RolePicker({ next = "/" }: { next?: string }) {
  return (
    <>
      <div className="flex flex-col gap-4">
        {CHOICES.map((choice) => (
          <Link
            key={choice.value}
            href={signUpHref(choice.value, next)}
            className={cn(
              "group flex flex-col items-center gap-4 rounded-lg bg-gray-0 px-5 py-5 shadow-card transition-shadow hover:shadow-raised",
              focusRing,
            )}
          >
            <Image
              src={choice.image}
              alt=""
              width={220}
              height={140}
              className="h-28 w-auto object-contain"
            />
            <span className="w-full rounded-sm bg-blue-subtle py-2.5 text-center text-body font-medium text-primary">
              {choice.label}
            </span>
          </Link>
        ))}
      </div>

      <p className="text-center text-body-sm text-gray-500">
        Already have an account?{" "}
        <Link
          href={withNext("/login", next)}
          className={cn("rounded-xs text-primary underline underline-offset-4", focusRing)}
        >
          Log in
        </Link>
      </p>
    </>
  );
}
