import { Badge } from "@route-kit/ui/components/badge";
import { Separator } from "@route-kit/ui/components/separator";
import { Link } from "@tanstack/react-router";
import { GitBranchIcon } from "lucide-react";

import { ModeToggle } from "./mode-toggle";

interface HeaderProps {
  apiStatus?: "ok" | "degraded" | "offline" | "loading";
}

const Header = ({ apiStatus }: HeaderProps) => {
  let statusBadge = null;
  if (apiStatus === "ok") {
    statusBadge = <Badge variant="secondary">API Online</Badge>;
  } else if (apiStatus === "degraded") {
    statusBadge = <Badge variant="outline">API Degraded</Badge>;
  } else if (apiStatus === "offline") {
    statusBadge = <Badge variant="destructive">API Offline</Badge>;
  }

  return (
    <header className="bg-background">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <Link
            className="flex items-center gap-2 font-mono text-sm font-semibold tracking-tight"
            to="/"
          >
            <GitBranchIcon className="size-4" />
            <span>route-kit</span>
          </Link>
          <Badge variant="outline">CeFi + DeFi</Badge>
          {statusBadge}
        </div>
        <div className="flex items-center gap-2">
          <ModeToggle />
        </div>
      </div>
      <Separator />
    </header>
  );
};

export default Header;
