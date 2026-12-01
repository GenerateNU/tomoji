import Image from "next/image";
import Link from "next/link";
import { withNext } from "../lib/access";
import type { AccountType } from "../lib/rules";

function signUpHref(role: AccountType, next: string): string {
  const params = new URLSearchParams({ role });
  if (next !== "/") params.set("next", next);
  return `/signup?${params.toString()}`;
}

const CHOICES: { value: AccountType; label: string; image: string }[] = [
  { value: "creator", label: "I'm a creator", image: "/onboarding/role-creator.png" },
  { value: "company", label: "I'm hiring creators", image: "/onboarding/role-company.png" },
];

/** The first signup screen: which kind of account this will be. */
export function RolePicker({ next = "/" }: { next?: string }) {
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">How will you use Ohani?</h1>
      <div className="grid gap-4 sm:grid-cols-2">
        {CHOICES.map((choice) => (
          <Link
            key={choice.value}
            href={signUpHref(choice.value, next)}
            className="group grid overflow-hidden rounded-xl border transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <Image
              src={choice.image}
              alt=""
              width={320}
              height={210}
              className="aspect-[3/2] w-full bg-blue-subtle object-cover"
            />
            <span className="px-3 py-3 text-center text-sm font-medium">{choice.label}</span>
          </Link>
        ))}
      </div>
      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href={withNext("/login", next)} className="underline underline-offset-4">
          Log in
        </Link>
      </p>
    </div>
  );
}
