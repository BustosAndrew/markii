import { ThemeSwitch } from "@/components/theme-switch";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="relative min-h-screen bg-background text-foreground">
      <ThemeSwitch className="absolute top-3 right-3 sm:top-5 sm:right-5" />
      {children}
    </div>
  );
}
