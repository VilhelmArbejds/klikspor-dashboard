/** Den faste adresse, som pixel og webhooks skal pege på (ikke en enkelt deploy-adresse). */
export function appUrl(): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return "https://" + process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return "https://klikspor-dashboard.vercel.app";
}
