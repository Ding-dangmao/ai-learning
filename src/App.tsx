import { Suspense, lazy } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "./hooks/auth";
import { ContentModeProvider } from "./hooks/content";
import { PersonalizationDiscoveryProvider } from "./contexts/PersonalizationDiscoveryContext";
import { I18nProvider } from "./i18n";
import { ThemeProvider } from "./components/theme";
import { OnboardingOrchestrator } from "./components/onboarding/OnboardingOrchestrator";
import { DailyArticleQuotaBadge } from "./components/quota/DailyArticleQuotaBadge";
import { ActivityTrajectoryBridge } from "./components/analytics/ActivityTrajectoryBridge";
import { ArchiveLoginInviteModal } from "./components/home/archive/ArchiveLoginInviteModal";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Toaster } from "./components/ui/toaster";

const HomePage = lazy(() => import("./pages/HomePage"));
const SignIn = lazy(() => import("./pages/SignIn"));
const SignUp = lazy(() => import("./pages/SignUp"));
const SignUpSuccess = lazy(() => import("./pages/SignUpSuccess"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ProjectsPage = lazy(() => import("./pages/ProjectsPage"));
const PlanPage = lazy(() => import("./pages/PlanPage"));
const ContentPage = lazy(() => import("./pages/ContentPage"));
const TutorialAssessmentPage = lazy(() => import("./pages/TutorialAssessmentPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const PricingPage = lazy(() => import("./pages/PricingPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const CapabilityMapPage = lazy(() => import("./pages/CapabilityMapPage"));
const Community = lazy(() => import("./pages/Community"));
const AdminGenerateTopics = lazy(() => import("./pages/AdminGenerateTopics"));
const BookLearningPage = lazy(() => import("./pages/BookLearningPage"));
const CurriculumPage = lazy(() => import("./pages/CurriculumPage"));
const CurriculumTrackPage = lazy(() => import("./pages/CurriculumTrackPage"));
const ArchivePage = lazy(() => import("./pages/ArchivePage"));
const ShareArticlePage = lazy(() => import("./pages/ShareArticlePage"));

function RouteFallback() {
  return (
    <div className="min-h-[40vh] flex items-center justify-center text-sm text-muted-foreground">
      加载中...
    </div>
  );
}

function AppContent() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/home" element={<Navigate to="/" replace />} />
        <Route path="/archive" element={<ArchivePage />} />
        <Route path="/sign-in" element={<SignIn />} />
        <Route path="/sign-up" element={<SignUp />} />
        <Route path="/signup-success" element={<SignUpSuccess />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/auth" element={<Navigate to="/sign-in" replace />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/community" element={<Community />} />
        <Route path="/book-learning" element={<BookLearningPage />} />
        <Route path="/curriculum" element={<CurriculumPage />} />
        <Route path="/curriculum/:trackId" element={<CurriculumTrackPage />} />
        <Route path="/plan" element={<PlanPage />} />
        <Route path="/content/:pathId/assessment" element={<TutorialAssessmentPage />} />
        <Route path="/content/:pathId/step/:stepIndex" element={<ContentPage />} />
        <Route path="/content/:pathId" element={<ContentPage />} />
        <Route path="/s/:token" element={<ShareArticlePage />} />
        <Route path="/share/article/:token" element={<ShareArticlePage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/capability" element={<CapabilityMapPage />} />
        <Route path="/admin/generate-topics" element={<AdminGenerateTopics />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <I18nProvider>
        <ThemeProvider>
          <BrowserRouter>
            <AuthProvider>
              <ContentModeProvider>
                <PersonalizationDiscoveryProvider>
                  <ActivityTrajectoryBridge />
                  <OnboardingOrchestrator />
                  <DailyArticleQuotaBadge />
                  <ArchiveLoginInviteModal />
                  <Toaster />
                  <ErrorBoundary>
                    <AppContent />
                  </ErrorBoundary>
                </PersonalizationDiscoveryProvider>
              </ContentModeProvider>
            </AuthProvider>
          </BrowserRouter>
        </ThemeProvider>
      </I18nProvider>
    </ErrorBoundary>
  );
}
