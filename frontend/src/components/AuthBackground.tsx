import { ReactNode, useEffect, useState } from "react";
import { api } from "../lib/api";

/**
 * Background used by all unauthenticated / standalone auth pages (login,
 * MFA challenge/setup, SafeShare, OIDC callback). The logo is intentionally
 * not part of this wrapper.
 */
export function AuthBackground({
  children,
  background,
  className = "",
}: {
  children: ReactNode;
  background?: string;
  className?: string;
}) {
  const [color, setColor] = useState(background || "#1a1d23");

  useEffect(() => {
    if (background !== undefined) {
      setColor(background || "#1a1d23");
      return;
    }
    let active = true;
    api<{ background: string }>("/api/login-branding")
      .then((branding) => {
        if (active) setColor(branding.background || "#1a1d23");
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [background]);

  return (
    <div
      className={`flex min-h-screen items-center justify-center overflow-y-auto bg-cover bg-center bg-no-repeat p-4 ${className}`}
      style={{ backgroundColor: color, backgroundImage: "url(/login-background.svg)" }}
    >
      {children}
    </div>
  );
}
