export {
  AdminOverviewPage,
  AdminSitesPage,
  AdminTokensPage,
  IndieAuthConsentPage,
  MintedTokenPage,
  renderAdminOverviewPage,
  renderAdminSitesPage,
  renderAdminTokensPage,
  renderIndieAuthConsentPage,
  renderMintedTokenPage,
  type AdminOverviewPageProps,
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
  ScopeCheckboxes,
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
  type ScopeCheckboxesProps,
} from "./components";
export { resolveNotice, type NoticeBanner, type NoticeKey, type NoticeTone } from "./notices";
export {
  HomePage,
  LoginPage,
  renderErrorPage,
  renderHomePage,
  renderHtmlPage,
  renderLoginPage,
  type HomePageProps,
  type LoginPageProps,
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
