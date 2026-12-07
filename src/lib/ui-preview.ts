import "server-only";

export function isUiPreviewEnabled() {
  return process.env.NODE_ENV === "development" && process.env.VERCEL !== "1" && process.env.IMO_UI_PREVIEW !== "0";
}
