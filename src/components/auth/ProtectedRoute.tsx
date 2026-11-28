import { Outlet, useNavigate } from "react-router";
import { useEffect } from "react";
import { getToken, getTokenExpiry } from "../../api/client";

/**
 * Protects routes that require JWT. Redirects to /signin if no token.
 */
export default function ProtectedRoute() {
  const navigate = useNavigate();
  const token = getToken();
  const expiresAt = getTokenExpiry();
  const hasValidSession = !!token && expiresAt !== null && expiresAt > Date.now();

  useEffect(() => {
    if (!hasValidSession) {
      navigate("/signin", { replace: true });
    }
  }, [hasValidSession, navigate]);

  if (!hasValidSession) {
    return (
      <div style={{ minHeight: "60vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#f9fafb", color: "#374151" }}>
        <p>Redirecting to sign in…</p>
      </div>
    );
  }
  return <Outlet />;
}
