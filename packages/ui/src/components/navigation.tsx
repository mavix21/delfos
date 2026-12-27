import {
  NavigationMenu,
  NavigationMenuIndicator,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from "@ui-sdk/react/navigation-menu";
import type { ReactElement, ReactNode } from "react";
import { interactive } from "./button";

export function Navigation({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <NavigationMenu
      aria-label={label}
      className="group relative h-full max-nav:fixed max-nav:inset-x-0 max-nav:bottom-0 max-nav:z-20 max-nav:h-navigation max-nav:border-t max-nav:border-hairline max-nav:bg-canvas max-nav:pb-safe"
    >
      <NavigationMenuList className="flex h-full items-center nav:gap-6 wide:gap-12">
        {children}
      </NavigationMenuList>
      <NavigationMenuIndicator className="pointer-events-none absolute bottom-1 left-0 h-1 w-16 navigation-position rounded-full bg-market-up transition-transform duration-move ease-in-out-cubic group-has-focus-visible:transition-none not-data-visible:hidden motion-reduce:transition-none max-nav:top-0 max-nav:w-10" />
    </NavigationMenu>
  );
}

export function NavigationLink({
  link,
  icon,
  isCurrent,
  dot = false,
  children,
}: {
  link: ReactElement;
  icon: ReactNode;
  isCurrent: boolean;
  dot?: boolean;
  children: ReactNode;
}) {
  return (
    <NavigationMenuItem className="h-full max-nav:flex-1">
      <NavigationMenuLink
        render={link}
        current={isCurrent}
        className={`${interactive} flex h-full flex-col items-center justify-center gap-1 rounded-sm text-small whitespace-nowrap text-secondary hover:text-primary data-current:text-primary nav:flex-row nav:gap-2 nav:text-button`}
      >
        <span className="nav:hidden" aria-hidden="true">
          {icon}
        </span>
        {dot && (
          <span
            className="hidden size-2 rounded-full bg-market-up nav:block"
            aria-hidden="true"
          />
        )}
        {children}
      </NavigationMenuLink>
    </NavigationMenuItem>
  );
}
