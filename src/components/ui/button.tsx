import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { iconProps, type IconComponent } from "@/lib/icons";
import { focusRing, ghostFade, overlayOnDark, overlayOnLight } from "@/lib/styles";
import { cn } from "@/lib/utils";

// Figma "Button": variants are named as in Figma. Filled buttons tint their
// fill on hover and press with a gradient overlay; ghost buttons fade instead.
// Every variant dims to 40% when disabled.
const buttonVariants = cva(
  cn(
    "group/button inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-sm font-medium whitespace-nowrap transition-[background-image,opacity] select-none disabled:cursor-not-allowed disabled:opacity-40 aria-invalid:ring-4 aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
    focusRing,
  ),
  {
    variants: {
      variant: {
        special: cn("bg-special text-special-foreground", overlayOnLight),
        primary: cn("bg-primary text-primary-foreground", overlayOnDark),
        "primary-subtle": cn("bg-blue-subtle text-primary", overlayOnLight),
        "primary-ghost": cn("text-primary", ghostFade),
        secondary: cn("bg-secondary text-secondary-foreground", overlayOnDark),
        "secondary-subtle": cn("bg-gray-50 text-foreground", overlayOnLight),
        "secondary-ghost": cn("text-foreground", ghostFade),
        destructive: cn("bg-red-600 text-white", overlayOnDark),
        "destructive-subtle": cn("bg-red-100 text-red-700", overlayOnLight),
        "destructive-ghost": cn("text-red-700", ghostFade),
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        sm: "h-8.25 px-3 text-body",
        default: "h-11.25 px-4 text-body",
        // Alias of default, for callers who think in sm/md.
        md: "h-11.25 px-4 text-body",
        "icon-sm": "size-8.25",
        icon: "size-11.25",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "primary",
  size = "default",
  icon: Icon,
  trailingIcon: TrailingIcon,
  fullWidth,
  ...props
}: ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    icon?: IconComponent;
    trailingIcon?: IconComponent;
    fullWidth?: boolean;
  }) {
  // Only replace children when an icon is present, so `render` elements that
  // carry their own content keep working.
  const withIcons =
    Icon || TrailingIcon
      ? {
          children: (
            <>
              {Icon ? <Icon {...iconProps} /> : null}
              {props.children}
              {TrailingIcon ? <TrailingIcon {...iconProps} /> : null}
            </>
          ),
        }
      : null;
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }), fullWidth && "w-full")}
      {...props}
      {...withIcons}
    />
  );
}

export { Button, buttonVariants };
