/**
 * Returns the public URL customers should use to open Second Visit.
 * Set VITE_APP_URL in .env.local for local/tunnel testing and production.
 */
export const getPublicAppUrl = (): string => {
  const configuredUrl = import.meta.env.VITE_APP_URL?.trim();
  const baseUrl = configuredUrl || window.location.origin;
  return baseUrl.replace(/\/+$/, "");
};
