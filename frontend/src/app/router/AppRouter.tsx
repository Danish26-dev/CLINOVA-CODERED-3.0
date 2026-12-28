import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";

import { PublicLayout } from "../layouts/PublicLayout";
import { OnboardingLayout } from "../layouts/OnboardingLayout";
import { CommandLayout } from "../layouts/CommandLayout";
import { PatientLayout } from "../layouts/PatientLayout";
import { ProtectedRoute } from "../providers/ProtectedRoute";

// public
import { LandingPage } from "../../features/landing/LandingPage";
import { ProductPage } from "../../features/landing/ProductPage";
import { AirGentsOverviewPage } from "../../features/landing/AirGentsOverviewPage";
import { LoginPage } from "../../features/authentication/LoginPage";

// hospital onboarding
import { DiscoverStep } from "../../features/hospital-onboarding/DiscoverStep";
import { VerifyStep } from "../../features/hospital-onboarding/VerifyStep";
import { ReceptionStep } from "../../features/hospital-onboarding/ReceptionStep";
import { AirGentsStep } from "../../features/hospital-onboarding/AirGentsStep";
import { SpatialStep } from "../../features/hospital-onboarding/SpatialStep";
import { ReviewStep } from "../../features/hospital-onboarding/ReviewStep";

// command
import { OverviewPage } from "../../features/command/OverviewPage";
import { ReceptionPage } from "../../features/command/ReceptionPage";
import { AirGentsPage } from "../../features/command/AirGentsPage";
import { JourneysPage } from "../../features/command/JourneysPage";
import { CommandSpatialPage } from "../../features/command/CommandSpatialPage";
import { AppointmentsPage } from "../../features/command/AppointmentsPage";
import { CallCentrePage } from "../../features/command/CallCentrePage";
import { EscalationsPage } from "../../features/command/EscalationsPage";
import { StaffPage } from "../../features/command/StaffPage";
import { SettingsPage } from "../../features/command/SettingsPage";

// patient
import { PatientHomePage } from "../../features/patients/PatientHomePage";
import { PatientAppointmentsPage } from "../../features/patients/PatientAppointmentsPage";
import { PatientJourneyPage } from "../../features/patients/PatientJourneyPage";
import { PatientNavigationPage } from "../../features/patients/PatientNavigationPage";
import { PatientReceptionPage } from "../../features/patients/PatientReceptionPage";

// spatial mapping PWA
import { MobileSpatialMappingPage } from "../../features/spatial-studio/MobileSpatialMappingPage";
import { SpatialStudioPage } from "../../features/spatial-studio/SpatialStudioPage";
import { PatientNavigatePage } from "../../features/patients/PatientNavigatePage";
import { AppHomePage } from "../../features/airgent-app/AppHomePage";
import { DeployPage } from "../../features/airgent-app/DeployPage";
import { VisitPage } from "../../features/airgent-app/VisitPage";
import { ArTestPage } from "../../features/airgent-app/ArTestPage";
import { DeployAirgentsPage } from "../../features/command/DeployAirgentsPage";
import { ArDiagnosticsPage } from "../../features/spatial-studio/ArDiagnosticsPage";

import { NotFoundPage } from "../../features/landing/NotFoundPage";

export function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        {/* ---- public ---- */}
        <Route element={<PublicLayout />}>
          <Route path="/" element={<LandingPage />} />
          <Route path="/product" element={<ProductPage />} />
          <Route path="/airgents" element={<AirGentsOverviewPage />} />
        </Route>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<LoginPage />} />

        {/* ---- hospital onboarding ---- */}
        <Route
          path="/hospital/onboarding"
          element={
            <ProtectedRoute role="hospital">
              <OnboardingLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<DiscoverStep />} />
          <Route path="discover" element={<DiscoverStep />} />
          <Route path="verify" element={<VerifyStep />} />
          <Route path="reception" element={<ReceptionStep />} />
          <Route path="airgents" element={<AirGentsStep />} />
          <Route path="spatial" element={<SpatialStep />} />
          <Route path="review" element={<ReviewStep />} />
        </Route>

        {/* ---- CLINOVA Command ---- */}
        <Route
          path="/hospital/command"
          element={
            <ProtectedRoute role="hospital">
              <CommandLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<OverviewPage />} />
          <Route path="reception" element={<ReceptionPage />} />
          <Route path="airgents" element={<AirGentsPage />} />
          <Route path="journeys" element={<JourneysPage />} />
          <Route path="deploy-airgents" element={<DeployAirgentsPage />} />
          <Route path="spatial" element={<CommandSpatialPage />} />
          <Route path="spatial-studio" element={<SpatialStudioPage />} />
          <Route path="appointments" element={<AppointmentsPage />} />
          <Route path="call-centre" element={<CallCentrePage />} />
          <Route path="escalations" element={<EscalationsPage />} />
          <Route path="staff" element={<StaffPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>

        {/* ---- patient app ---- */}
        <Route path="/patient/connect" element={<LoginPage />} />
        <Route
          element={
            <ProtectedRoute role="patient">
              <PatientLayout />
            </ProtectedRoute>
          }
        >
          <Route path="/patient/home" element={<PatientHomePage />} />
          <Route path="/patient/appointments" element={<PatientAppointmentsPage />} />
          <Route path="/patient/journey" element={<PatientJourneyPage />} />
          <Route path="/patient/navigation" element={<PatientNavigationPage />} />
          <Route path="/patient/reception" element={<PatientReceptionPage />} />
          <Route path="/patient/profile" element={<PatientHomePage />} />
        </Route>

        <Route path="/spatial-studio" element={<Navigate to="/hospital/command/spatial-studio" replace />} />

        {/* ---- mobile spatial mapping PWA (not role-gated: opened via a shared link/token) ---- */}
        <Route path="/spatial-map/diagnostics" element={<ArDiagnosticsPage />} />
        <Route path="/spatial-map/:sessionToken" element={<MobileSpatialMappingPage />} />
        {/* ---- CLINOVA AirGent PWA (installable, scope /app/) ---- */}
        <Route path="/app" element={<AppHomePage />} />
        <Route path="/app/deploy/:token" element={<DeployPage />} />
        <Route path="/app/ar-test" element={<ArTestPage />} />
        <Route path="/app/visit/:hospitalId" element={<VisitPage />} />
        {/* ---- patient on-site navigation (not role-gated: opened via the link reception issues) ---- */}
        <Route path="/patient/navigate/:token" element={<PatientNavigatePage />} />

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}
