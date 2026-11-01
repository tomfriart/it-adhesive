import { useNavigate } from "react-router-dom";
import { AuthBackground } from "../components/AuthBackground";
import { MfaEnrollment } from "../components/MfaEnrollment";
import { useAuth } from "../lib/auth";

export function MfaSetupPage() {
  const navigate = useNavigate();
  const { refresh } = useAuth();

  return (
    <AuthBackground>
      <div className="w-full max-w-lg">
        <div className="mb-4 text-center">
          <h1 className="text-lg font-semibold">MFA setup required</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Your administrator requires multi-factor authentication before you can use
            IT-Adhesive.
          </p>
        </div>
        <MfaEnrollment
          forced
          onComplete={() => {
            // Forced setup returns a full session payload after confirmation.
            // Refresh as a fallback for the self-service path.
            refresh().finally(() => navigate("/", { replace: true }));
          }}
        />
      </div>
    </AuthBackground>
  );
}
