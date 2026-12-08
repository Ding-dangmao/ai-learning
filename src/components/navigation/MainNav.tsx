import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/auth";
import { cn } from "@/lib/utils";
import {
  Menu,
  User,
  UserCircle,
} from "lucide-react";
import { UserNav } from "@/components/navigation";
import { LanguageSwitcher } from "@/components/navigation/LanguageSwitcher";
import { ThemeSwitcher } from "@/components/theme";
import { useI18n } from "@/i18n";

interface MainNavProps extends React.HTMLAttributes<HTMLElement> {}

export function MainNav({ className }: MainNavProps) {
  const location = useLocation();
  const { user, signOut } = useAuth();
  const { t } = useI18n();
  const isActive = (path: string) => location.pathname === path;

  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const navigate = useNavigate();

  const toggleMobileMenu = () => {
    setIsMobileMenuOpen(!isMobileMenuOpen);
  };

  const closeMobileMenu = () => {
    setIsMobileMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-50 w-full bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="container flex h-16 items-center">
        <div className="mr-2 flex md:hidden">
          <Link to="/" className="flex items-center gap-2">
            <img
              src="/images/brand-logo.png"
              alt={t.common.brand}
              className="h-8 w-8 object-contain"
            />
            <span className="text-lg sm:text-xl font-black text-gradient tracking-tight">
              {t.common.brand}
            </span>
          </Link>
        </div>
        <div className="mr-4 hidden md:flex">
          <Link to="/" className="mr-6 flex items-center gap-3">
            <img
              src="/images/brand-logo.png"
              alt={t.common.brand}
              className="h-10 w-10 object-contain"
            />
            <div className="flex flex-col">
              <span className="text-xl lg:text-2xl font-black text-gradient tracking-tight">
                {t.common.brand}
              </span>
              <span className="text-[11px] font-semibold text-foreground/60 tracking-wide">
                {t.common.byEnterprise}
              </span>
            </div>
          </Link>
        </div>
        <div className="ml-auto flex items-center gap-3 md:gap-6 md:space-x-8">
          <nav className="hidden md:flex items-center space-x-6 text-base font-medium">
            <Link
              to="/projects"
              className={cn(
                "transition-colors hover:text-foreground/80",
                isActive("/projects")
                  ? "text-foreground font-semibold"
                  : "text-foreground/60"
              )}
            >
              {t.nav.projects}
            </Link>
            <Link
              to="/community"
              className={cn(
                "transition-colors hover:text-foreground/80",
                isActive("/community")
                  ? "text-foreground font-semibold"
                  : "text-foreground/60"
              )}
            >
              {t.nav.community}
            </Link>
            <Link
              to="/book-learning"
              className={cn(
                "transition-colors hover:text-foreground/80",
                isActive("/book-learning")
                  ? "text-foreground font-semibold"
                  : "text-foreground/60"
              )}
            >
              {t.nav.bookLearning}
            </Link>
            <Link
              to="/curriculum"
              className={cn(
                "transition-colors hover:text-foreground/80",
                location.pathname.startsWith("/curriculum")
                  ? "text-foreground font-semibold"
                  : "text-foreground/60"
              )}
            >
              {t.nav.curriculum}
            </Link>
            <Link
              to="/pricing"
              className={cn(
                "transition-colors hover:text-foreground/80",
                isActive("/pricing")
                  ? "text-foreground font-semibold"
                  : "text-foreground/60"
              )}
            >
              订阅
            </Link>
          </nav>
          <ThemeSwitcher className="hidden sm:inline-flex" />
          <LanguageSwitcher className="hidden sm:inline-flex" />
          {user ? (
            <UserNav />
          ) : (
            <div className="hidden md:flex items-center gap-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate("/sign-in")}
                className="border-2 border-primary text-primary rounded-full px-5 py-2.5 bg-background hover:bg-muted text-sm md:text-base"
              >
                {t.nav.signIn}
              </Button>
              <Button
                size="sm"
                onClick={() => navigate("/sign-up")}
                className="brand-gradient text-white rounded-full px-5 py-2.5 shadow hover:opacity-90 text-sm md:text-base"
              >
                {t.nav.signUp}
              </Button>
            </div>
          )}
          <Sheet open={isMobileMenuOpen} onOpenChange={setIsMobileMenuOpen}>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                className="mr-2 p-3 md:hidden"
                onClick={toggleMobileMenu}
              >
                <Menu className="h-6 w-6" />
                <span className="sr-only">{t.nav.openSidebar}</span>
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="sm:max-w-sm">
              <SheetHeader className="text-left">
                <SheetTitle>{t.nav.menu}</SheetTitle>
                <SheetDescription>
                  {t.nav.menuDesc}
                </SheetDescription>
              </SheetHeader>
              <div className="mt-4">
                <div className="flex items-center gap-3 mb-4">
                  <img
                    src="/images/brand-logo.png"
                    alt={t.common.brand}
                    className="h-10 w-10 object-contain"
                  />
                  <div className="flex flex-col">
                    <span className="text-xl font-black text-gradient tracking-tight">
                      {t.common.brand}
                    </span>
                    <span className="text-[10px] font-semibold text-foreground/60 tracking-wide mt-1">
                      {t.common.byEnterprise}
                    </span>
                  </div>
                </div>
                <div className="px-4 mb-4 flex flex-wrap items-center gap-2">
                  <ThemeSwitcher />
                  <LanguageSwitcher />
                </div>
                {user && (
                  <Link
                    to="/profile"
                    className="flex items-center space-x-2 py-2 px-4 rounded-md hover:bg-secondary"
                    onClick={closeMobileMenu}
                  >
                    <UserCircle className="h-6 w-6 text-brand-purple" />
                    <span>{t.nav.myProfile}</span>
                  </Link>
                )}
                <Link
                  to="/projects"
                  className="flex items-center space-x-2 py-2 px-4 rounded-md hover:bg-secondary"
                  onClick={closeMobileMenu}
                >
                  <User className="h-6 w-6 text-brand-purple" />
                  <span>{t.nav.projects}</span>
                </Link>
                <Link
                  to="/community"
                  className="flex items-center space-x-2 py-2 px-4 rounded-md hover:bg-secondary"
                  onClick={closeMobileMenu}
                >
                  <span className="text-brand-purple font-semibold text-sm">C</span>
                  <span>{t.nav.community}</span>
                </Link>
                <Link
                  to="/book-learning"
                  className="flex items-center space-x-2 py-2 px-4 rounded-md hover:bg-secondary"
                  onClick={closeMobileMenu}
                >
                  <span className="text-brand-purple font-semibold text-sm">B</span>
                  <span>{t.nav.bookLearning}</span>
                </Link>
                <Link
                  to="/curriculum"
                  className="flex items-center space-x-2 py-2 px-4 rounded-md hover:bg-secondary"
                  onClick={closeMobileMenu}
                >
                  <span className="text-brand-purple font-semibold text-sm">P</span>
                  <span>{t.nav.curriculum}</span>
                </Link>
                <Link
                  to="/pricing"
                  className="flex items-center space-x-2 py-2 px-4 rounded-md hover:bg-secondary"
                  onClick={closeMobileMenu}
                >
                  <span className="text-brand-purple font-semibold text-sm">¥</span>
                  <span>订阅方案</span>
                </Link>
                {!user && (
                  <div className="flex items-center gap-3 px-4 pt-2">
                    <Button
                      variant="outline"
                      className="flex-1"
                      onClick={() => {
                        navigate("/sign-in");
                        closeMobileMenu();
                      }}
                    >
                      {t.nav.signIn}
                    </Button>
                    <Button
                      className="flex-1 brand-gradient text-white"
                      onClick={() => {
                        navigate("/sign-up");
                        closeMobileMenu();
                      }}
                    >
                      {t.nav.signUp}
                    </Button>
                  </div>
                )}
                {user && (
                  <Button
                    variant="outline"
                    className="w-full mt-3"
                    onClick={() => {
                      signOut();
                      closeMobileMenu();
                    }}
                  >
                    {t.nav.logout}
                  </Button>
                )}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
