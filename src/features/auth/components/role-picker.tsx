import Image from "next/image";
import Link from "next/link";
import { Logo } from "@/components/logo";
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
    <main className="flex min-h-dvh flex-col items-center justify-center bg-gray-0 px-6 py-12">
      <div className="flex w-full max-w-md flex-col gap-6">
        <Logo size={20} />
        <div className="flex flex-col gap-2">
          <h1 className="text-heading-lg font-medium text-gray-950">How will you use Ohani?</h1>
          <p className="text-body font-normal text-gray-500">Choose the path that fits you.</p>
        </div>

        <div className="flex flex-col gap-4">
          {CHOICES.map((choice) => (
            <Link
              key={choice.value}
              href={signUpHref(choice.value, next)}
              className={cn(
                "group flex flex-col items-center gap-5 rounded-lg bg-gray-0 px-6 py-6 shadow-card transition-shadow hover:shadow-raised",
                focusRing,
              )}
            >
              <Image
                src={choice.image}
                alt=""
                width={220}
                height={160}
                className="h-36 w-auto object-contain"
              />
              <span className="w-full rounded-sm bg-blue-subtle py-3 text-center text-body font-medium text-primary">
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
      </div>
    </main>
  );
}
