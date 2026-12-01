import type { Metadata } from "next";
import { Logo } from "@/components/logo";
import { AuthLayout } from "@/features/auth/components/auth-layout";
import { RolePicker } from "@/features/auth/components/role-picker";
import { SignUpForm } from "@/features/auth/components/sign-up-form";
import { safeNext } from "@/features/auth/lib/access";
import { isAccountType } from "@/features/auth/lib/rules";

export const metadata: Metadata = { title: "Sign up · Tomoji" };

/** Asks which kind of account first, then collects the details for it. */
export default async function SignUpPage(props: PageProps<"/signup">) {
  const { next, role } = await props.searchParams;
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

  return (
    <AuthLayout
      title="Welcome to Tomoji!"
      description={
        role === "company"
          ? "Create your account to start working with creators."
          : "Create your account to start connecting with tech companies today."
      }
    >
      <SignUpForm next={safe} accountType={role} />
    </AuthLayout>
  );
}
