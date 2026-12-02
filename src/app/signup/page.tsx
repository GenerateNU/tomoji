import type { Metadata } from "next";
import { Logo } from "@/components/logo";
import { AuthLayout } from "@/features/auth/components/auth-layout";
import { CompanyNameForm } from "@/features/auth/components/company-name-form";
import { RolePicker } from "@/features/auth/components/role-picker";
import { SignUpForm } from "@/features/auth/components/sign-up-form";
import { safeNext } from "@/features/auth/lib/access";
import { readPendingCompany } from "@/features/auth/lib/pending-company";
import { isAccountType } from "@/features/auth/lib/rules";

/** Shown when the name a company was holding can no longer be used. */
const COMPANY_NAME_UNUSABLE = "We couldn't use that company name. Enter a different one.";

export const metadata: Metadata = { title: "Sign up · Tomoji" };

/**
 * Three screens on one route, so back and forward both work: which kind of
 * account, then a company's name, then the details for either.
 */
export default async function SignUpPage(props: PageProps<"/signup">) {
  const { next, role, step, error } = await props.searchParams;
  const safe = safeNext(next);

  if (!isAccountType(role)) {
    return (
      <AuthLayout
        brand={<Logo size={20} />}
        title="How will you use Ohani?"
        description="Choose the path that fits you."
      >
        <RolePicker next={safe} />
      </AuthLayout>
    );
  }

  const company = role === "company";
  // Everything after this screen reads the name from the hold it sets, so
  // reaching the details without one has to start over rather than carry on.
  const held = company ? await readPendingCompany() : null;
  if (company && (step !== "details" || held === null)) {
    return (
      <AuthLayout
        brand={<Logo size={20} />}
        title="Hi there, let's get to know your brand"
        description="Get started by creating your company profile"
      >
        <CompanyNameForm
          next={safe}
          // The hold expired, or someone claimed the name in between.
          notice={error === "company_name" ? COMPANY_NAME_UNUSABLE : null}
        />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      brand={<Logo size={20} />}
      title="Welcome to Ohani!"
      description={
        company
          ? "Create your account to start working with creators."
          : "Create your account to start connecting with tech companies today."
      }
    >
      <SignUpForm next={safe} accountType={role} />
    </AuthLayout>
  );
}
