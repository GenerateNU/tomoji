import {
  RiExternalLinkLine,
  RiGithubFill,
  RiLinkedinBoxFill,
  RiTwitterXLine,
} from "@remixicon/react";
import { iconProps, type IconComponent } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";

export function ProfileFact({ icon: Icon, value }: { icon: IconComponent; value: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-body-sm text-gray-700">
      <Icon {...iconProps} className="shrink-0 text-gray-500" />
      <span className="truncate">{value}</span>
    </span>
  );
}

export function ProfileChips({ label, values }: { label: string; values: string[] }) {
  if (values.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-body-sm text-gray-500">{label}</p>
      <ul className="flex flex-wrap gap-2">
        {values.map((value) => (
          <li key={value} className="rounded-sm bg-gray-50 px-2 py-1.5 text-body-sm text-gray-700">
            {value}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SocialIconLink({
  icon: Icon,
  label,
  href,
}: {
  icon: IconComponent;
  label: string;
  href: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      title={label}
      className={cn(
        "flex size-8 items-center justify-center rounded-sm bg-blue-subtle text-blue-primary transition-opacity hover:opacity-80",
        focusRing,
      )}
    >
      <Icon {...iconProps} size={18} aria-hidden />
      <span className="sr-only">{label}</span>
    </a>
  );
}

export function ExternalLinkChip({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className={cn(
        "flex items-center gap-1.5 rounded-sm bg-blue-subtle px-2 py-1.5 text-body-sm text-blue-primary transition-opacity hover:opacity-80",
        focusRing,
      )}
    >
      <RiExternalLinkLine {...iconProps} size={14} aria-hidden />
      <span className="max-w-48 truncate">{href}</span>
    </a>
  );
}

/** A creator's links; nothing at all when they have none. */
export function ProfileSocialLinks({
  xId,
  githubLink,
  linkedinLink,
  additionalLinks,
}: {
  xId?: string;
  githubLink?: string;
  linkedinLink?: string;
  additionalLinks: string[];
}) {
  const hasX = xId !== undefined && /^\d+$/.test(xId);
  const empty = !hasX && !githubLink && !linkedinLink && additionalLinks.length === 0;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-body-sm text-gray-500">Social links</p>
      {empty ? (
        <p className="text-body-sm text-gray-500">No links added</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {hasX && (
            <SocialIconLink icon={RiTwitterXLine} label="X" href={`https://x.com/i/user/${xId}`} />
          )}
          {githubLink && <SocialIconLink icon={RiGithubFill} label="GitHub" href={githubLink} />}
          {linkedinLink && (
            <SocialIconLink icon={RiLinkedinBoxFill} label="LinkedIn" href={linkedinLink} />
          )}
          {additionalLinks.map((link) => (
            <ExternalLinkChip key={link} href={link} />
          ))}
        </div>
      )}
    </div>
  );
}
