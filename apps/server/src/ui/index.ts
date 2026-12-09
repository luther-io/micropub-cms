export {
  AdminOverviewPage,
  AdminSettingsPage,
  AdminSitesPage,
  AdminTokensPage,
  IndieAuthConsentPage,
  MintedTokenPage,
  renderAdminOverviewPage,
  renderAdminSettingsPage,
  renderAdminSitesPage,
  renderAdminTokensPage,
  renderIndieAuthConsentPage,
  renderMintedTokenPage,
  type AdminOverviewPageProps,
  type AdminSettingsPageProps,
  type AdminSitesPageProps,
  type AdminTokensPageProps,
  type IndieAuthConsentPageProps,
  type MintTokenFormValues,
  type MintedTokenPageProps,
  type SiteFormValues,
  type TokenStatusFilter,
} from "./admin-pages";
export {
  ConfirmDialog,
  ConfirmTriggerButton,
  CopyButton,
  ErrorPage,
  PageShell,
  AccessPicker,
  READ_ONLY_SCOPES,
  READ_WRITE_SCOPES,
  accessLevelFor,
  StatusBanner,
  renderDocument,
  type AdminNavSection,
  type ConfirmDialogProps,
  type ConfirmTriggerButtonProps,
  type CopyButtonProps,
  type ErrorPageProps,
  type HeadLink,
  type PageLayout,
  type PageShellProps,
  type AccessLevel,
  type AccessPickerProps,
} from "./components";
export {
  AdminMediaPage,
  AdminPostDetailPage,
  AdminPostsPage,
  renderAdminMediaPage,
  renderAdminPostDetailPage,
  renderAdminPostsPage,
  type AdminMediaPageProps,
  type AdminPostDetailPageProps,
  type AdminPostsPageProps,
  type MediaAssetView,
  type ViewerPaging,
} from "./viewer-pages";
export { resolveNotice, type NoticeBanner, type NoticeKey, type NoticeTone } from "./notices";
export {
  HomePage,
  LoginPage,
  SiteProfilePage,
  renderErrorPage,
  renderHomePage,
  renderHtmlPage,
  renderLoginPage,
  renderSiteProfilePage,
  type HomePageProps,
  type LoginPageProps,
  type SiteProfilePageProps,
} from "./pages";

/** Escape untrusted text before interpolating into legacy HTML strings. */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
