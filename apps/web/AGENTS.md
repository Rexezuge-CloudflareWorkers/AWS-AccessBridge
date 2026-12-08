# AWS-AccessBridge — Web SPA

Scope: `apps/web/**`. Parent index: [`../../AGENTS.md`](../../AGENTS.md). Workspace and layer rules: [`../../docs/agents/repo/AGENTS.md`](../../docs/agents/repo/AGENTS.md).

Vite React SPA served at `/user/` — the canonical entry, protected by Cloudflare Access, so top-level navigation there triggers the Zero Trust login. Pages live under `/user/app/*`. Entry `src/main.tsx` → `src/SpaApp.tsx`: the kit's `LocalizedCurrentUserGate` over `hooks/useAuth` (sign-in on 401/403 only, a retry screen for any other failure, labels in all twelve locales owned by the kit), language state via the kit's `useSpaLanguage`, routing via `hooks/useRouter`, and a `SpaNavbar` with a controlled `LanguageSelector`.

## One request path

`src/lib/api.ts` holds the same-origin `@rexezuge/web` client (D1 bookmarks round-trip by default), `api.user` / `api.tokens` (`createContractClient` over `@aws-access-bridge/contracts`: `/user/me` and the tokens) and `apiRequest<T>`, the request helper for the endpoints still hand-typed (`docs/agents/contracts-todo.md`). The SDK owns response parsing and normalizes failures to `ServiceError`; the app's `isUnauthorized` predicate distinguishes a 401 from authorization failures and server errors. Service functions in `src/services/` keep endpoint paths and payload types and use `apiRequest` — never `fetch` inside a component or a hook. `apiRequest<T>` raises a `ServiceError` (not `SyntaxError`) for a non-JSON 2xx body, from the SDK.

## Shared web primitives come from the SDK

SDK 2.0 removed the kit's deprecated inline-style tokens (`cardStyle`, `inputStyle`, `tableCardStyle`, `thStyle`, `tdStyle`, `btnBlueStyle`, `btnGreenStyle`, `btnSmallStyle`). The admin tables and team sections still render with inline styles, so their exact 1.x values now live in `src/lib/legacyStyles.ts` — a local module, not a re-import from the kit. New surfaces use the kit's class-based primitives below.

Use `@rexezuge/web` for converged controls (`Spinner`, `Pagination`, `FocusInput`, `LoadingButton`, `LanguageSelector`, `ModalShell`, `NoticeBar`, `EmptyState`, `TypeToConfirmModal`, `ReadOnlyField`, `RefreshButton`, `Unauthorized`, `ConfirmDeleteModal`) and hooks (`useCurrentUser`, `useNotice`, `useCopyToClipboard`). Keep app-only pages, feature widgets, translations, and the backend-authoritative language save flow local. Map app labels through component props; do not fork a shared control just to call i18next. `globals.css` supplies the SDK's shared color variables — all 22 of them — **but the variables are necessary, not sufficient.** The kit's controls render the scanner's utility class names, and the scan root is the Vite project root, which excludes `node_modules`, so an adopted control is silent — its markup renders, its classes do not — unless `globals.css` names the kit as a source:

    @source '../node_modules/@rexezuge/web/dist';

That line is load-bearing; deleting it unstyles every kit primitive in the SPA. Note the **directory**, not `dist/*.js`: a glob is quietly narrower and would drop any non-`.js` file the kit ships. What makes the failure quiet is that the utilities our own components use survive the deletion — ten utilities belong to the kit alone, each with a visible symptom (a frozen spinner, an unstyled button background or focus ring, a missing modal overlay, a notice bar without its screen-reader prefix or centring). `scripts/build/verify-spa-shell.ts` (the `spa-shell` CI job, after the web build) fails when any is absent from the generated CSS.

**Do not spell a Tailwind utility class name in this file.** The scan root is `apps/web/**`, so the scanner reads this Markdown too, and a class named here is emitted into the production bundle whether or not the kit is a source — silently satisfying the gate above. Name the control (`Spinner`, `Button`, `ModalShell`, `NoticeBar`, `Unauthorized`) and what looks wrong without it. `test/scripts/spa-shell-checks.test.ts` asserts the property. There is **no `components/ui/` directory**; it was removed, and `AccessKeyModal` and `Unauthorized` are top-level components.

### Where a kit control is still _not_ adopted, and why

- **`useCopyToClipboard`, in `AccessKeyModal`.** The kit's reports failure by _silence_ — `copied` never becomes true. That is the wrong answer here: a refused clipboard write leaves a live AWS secret on screen and the operator believing it is on their clipboard. This component reports the refusal in words and points at the snippet. The kit's `ModalShell` around it _is_ adopted.
- **`useToast` (`hooks/useToast.ts`) stays.** Seventeen files thread `showMessage`. It is a four-line adapter over the kit's `useNotice`, reshaped back to this app's `{ type, text }` prop shape, and `AdminPage` — the only file that rendered the banner — has moved to `useNotice` + `NoticeBar` directly. The shim is deleted when the remaining call sites move, not before.

## Pure logic belongs in `lib/`, not in a component

| File                       | Holds                                                                                                                                                                                                                      |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/routes.ts`            | `routeForPathname` / `pathForView` / `isAdminPath` — the pathname↔view mapping, pure so it is testable without a DOM. `hooks/useRouter` owns the `location` read, the `history.pushState` write, and the popstate listener |
| `lib/presentation.ts`      | `pageNumbers`, `resourceStateColor`, `httpStatusColor`                                                                                                                                                                     |
| `lib/requestGuard.ts`      | `createRequestGuard` — the framework-free ordering rule behind `hooks/useRequestGuard.ts`                                                                                                                                  |
| `lib/authOutcome.ts`       | `classifyAuthFailure` — 401 → `expired-session`, everything else → `load-failed`                                                                                                                                           |
| `lib/format.ts`            | locale-aware dates and numbers; `formatAmount` renders a symbol-less "mixed currency" figure when the currency is `null`                                                                                                   |
| `lib/accountVisibility.ts` | `applyHiddenToggle` — the hidden-role toggle over a fetched account/role set, without a renderer                                                                                                                           |
| `lib/shellExport.ts`       | `formatShellExport`, the canonical home of the shell snippet (both rendered and copied text)                                                                                                                               |
| `lib/constants.ts`         | `ZERO_TRUST_AUTHENTICATION_PATH`, `DEFAULT_TEAM_ID`                                                                                                                                                                        |
| `lib/asyncAction.ts`       | `runAction` (rejection → a typed result with display text) and `afterSuccess` (run the refresh only after the write succeeded) — the shape `hooks/useAsyncAction.ts` wraps with busy state                                 |
| `lib/pagination.ts`        | `totalPages` / `clampPage` / `pageRange` — 1-based page arithmetic that reports `0` pages rather than `Infinity`/`NaN`                                                                                                     |
| `lib/numbers.ts`           | `parsePositiveNumber` — form strings to numbers; `NaN`, `0` and negatives return `null` so the caller shows its own error                                                                                                  |
| `lib/storage.ts`           | `readStoredInt` — the whole-number read from `localStorage`, with a fallback for absent, garbage, below-min and throwing storage                                                                                           |
| `lib/roleSelection.ts`     | `defaultRoleSelection` — defaults each account's selected role, returning the _same object_ when nothing changed so `setState` bails out                                                                                   |
| `lib/costTrends.ts`        | `maxTrend` (floored at 1), `trendBarPercent` (clamped to `[0, 100]`), `sortAccountsByCost`                                                                                                                                 |
| `lib/onboardingWizard.ts`  | the wizard's cross-step rules: steps, gates, and the credential/chain/role reducers                                                                                                                                        |
| `lib/onboardingBatches.ts` | `settleAll` — a sequential batch that counts failures instead of aborting                                                                                                                                                  |
| `lib/teamRoles.ts`         | `TEAM_ROLES` / `isTeamRole` — narrows a `<select>` value against the list the server accepts                                                                                                                               |
| `lib/errors.ts`            | `toErrorMessage` — one place that turns an unknown throw into display text                                                                                                                                                 |

Keep new pure logic there rather than as a module-private function inside a component — a private function inside a `.tsx` reads as covered when it is not, and the logic is untestable without a DOM. Dates and numbers must pass an explicit locale (`i18n.resolvedLanguage`); never rely on the ambient default.

## Overlapping requests must be guarded

Hooks and components that can issue overlapping requests **must** use `hooks/useRequestGuard.ts` (`begin()` / `isCurrent()` / `invalidate()`), never a hand-rolled counter. A slower earlier request must not render after a newer one — search boxes and pagination both trigger the overlap — and the check belongs before _every_ `setState`, including the loading flag. `AccountList` and `AuditLogsTab` were the two places that had no guard, which is why the rule lives in one tested factory rather than in each caller. Mount effects follow the `useCurrentUser` shape: a single promise chain with `setState` only inside `.then` / `.catch`. Event-handler fire-and-forget calls take an explicit `void` prefix.

## Toast state is shared, and its timer is ref-held

`hooks/useToast.ts` owns `message` / `showMessage` / `dismiss`, passed down as `showMessage`. `ShowMessage` is the exported prop type — take it rather than re-spelling `(type: 'success' | 'error', text: string) => void`. The dismissal timer lives in a ref, so a new toast replaces the old one's timer instead of being dismissed early by it, and unmounting does not leave a timer calling `setState` on a component that is gone.

Domain hooks `useTeams` / `useResources` / `useResource` / `useRouter` / `useAccountMutations` / `useOnboardingWizard` own fetching and state per vertical slice.

## A failure is not an empty answer

**`loadSummary` in `resourceService` throws; it does not resolve `null`.** It used to `return res.ok ? readJson(...) : null`, which made a 500 indistinguishable from an account with no resources — the inventory rendered its empty state and the failure was never surfaced. `useResources` already has a `summaryError` path for exactly this.

The kit's `CurrentUserGate` shows the sign-in screen for 401 and 403 only and a retry screen for everything else, since re-authenticating cannot fix a 500; its strings come from `@rexezuge/web/i18n`, so this app has no `auth.*` locale keys.

## All admin mutations go through `adminService`

The seven `components/admin/*Tab.tsx` files used to call the removed `apiFetch` directly. Now every mutation is an `adminService` function, which is what makes the contract visible in one place: two mismatches were hiding there — `cleanupOrphaned` typed `{deleted}` against the route's per-table `deletedCounts` + `failures`, and `enableDataCollection` sent a singular `collectionType` where the route requires `collectionTypes`.

## Components

`src/components/`: feature tabs — `AccountList` (+ `AccountRoleRow`, `HideRoleConfirmDialog`), `CostDashboard`, `ResourceInventory` (+ `ResourceRow`, `ResourceSummaryCards`), `AuditLogsTab`, `TeamsTab` (handlers only; sections in `teams/TeamListSection`, `teams/TeamMembersSection`, `teams/TeamAccountsSection`) — plus `AdminPage` (shell) with `admin/` one file per tab (`Credentials`, `Access`, `Accounts`, `RoleConfig`, `SpendAlerts`, `DataCollection`, `MaintenanceTab`), `OnboardingWizard` with `onboarding/` per-step components and `WizardProgress`, `SpaNavbar`, `AccessKeyModal`, and `Unauthorized`. `LanguageSelector` and the notice banner are the kit's.

### The onboarding wizard is split by step, and its rules live in `lib/`

`hooks/onboarding/*` holds one hook per step (`account`, `credentials`, `chain`, `roles`, `users`), composed by `hooks/useOnboardingWizard.ts`, so no file is over the god-file limit. The rules that span steps are pure functions in `lib/onboardingWizard.ts` — `WIZARD_STEP`, `canAdvanceFromStep`, `editCredentialField`, `editIntermediateRoleArn`, `addManualRole`, `validEmails` — tested in `test/web/WebPureLogic.test.ts` without a renderer. The cross-field invalidation is the design: editing a credential clears `credentialValidated` (but not `credentialStored`, which describes what the server already has), and editing the intermediate ARN clears `chainConfigured` while keeping `roleForDiscovery`. Each action has its own `WIZARD_BUSY` key; the account save used to borrow `'validate'`, which spun the Validate button on the next step. `lib/onboardingBatches.ts` holds the two sequential batch loops.

## The favicon is generated

`public/favicon.svg` is the bridge-mark icon and the **single source of truth** for it. The `favicon-inline` Vite plugin rewrites the `<link rel="icon">` placeholder in `index.html` into a `data:` URI at build time, so do not paste a data URI into `index.html` — a missing `public/favicon.svg` or a missing placeholder fails the build rather than shipping a broken icon.

`public/_routes.json` scopes Pages routing to `/`, `/user`, `/user/*`, `/api/*`, `/docs*`, `/openapi.*`, excluding `/assets/*`.

## Frontend Internationalization

SPA UI strings live in `src/locales/<tag>/translation.json` — **12 locales**: `en`, `de`, `fr`, `es`, `it`, `nl`, `pt`, `pl`, `ja`, `zh-CN`, `zh-TW`, `ko` — consumed via `useTranslation()`. Always pass the English default: `t('ns.key', 'English Default')`, so a missing key still renders.

- **Adding a key**: add it with its English default to `en/translation.json` first, then mirror it into the other 11 bundles. Validate with `pnpm run validate:locales` (`rexezuge locales validate --base en --call-sites apps/web/src`; `pnpm run checks` and the `locales` CI job run it): JSON validity, key parity with no extras, `{{placeholder}}` parity, no empty values (in `en` too), and every `t()` call site resolved against the bundles; keys no call site reaches are reported as advisories.
- **Lazy loading**: `src/i18n.ts` is `createSpaI18n` (`bundlesByTag` over `import.meta.glob`, English eager). Never statically import a non-English locale — importing the rest breaks code-splitting (Vite's `INEFFECTIVE_DYNAMIC_IMPORT` warning). `spaI18n.normalize` canonicalizes a tag (`zh-HK` and `zh-Hant-TW` resolve to `zh-TW`).
- **Detection precedence**: backend `preferredLanguage` (`GET /user/me`) > `localStorage('aws-access-bridge-lng')` > `navigator.language` > `en`. The kit's `useSpaLanguage` owns it (`language`, `status`, `pending`, `changeLanguage`, `<html lang>` sync); `SpaApp` supplies the `persist` callback (`PUT /user/me`, then reload the user) and shows the toasts, and an error state disables the controlled `LanguageSelector`.
- **There is no backend locale bundle.** `shared/src/i18n/` and its twelve empty `strings: {}` tables were removed: no `src` file called `getBackendStrings`, every table was empty, and all twelve declared `locale: 'en'`. `validate:locales` covers the web catalogs only, so a passing check says nothing about server-side text. If backend translation is ever added, start from `LocaleUtil` / `SUPPORTED_LOCALES` and add a validator in the same change.
- API error `Message` strings stay English, with stable `Type` codes. Translate display-side only.

## Web UI Text Conventions

**English-source** user-visible text in `apps/web/` must use **Title Case**: button labels, headings, card titles, section headers, form labels, placeholders, empty-state messages, toasts, confirm dialogs, `aria-label`, `<option>` text. Translations use each language's natural casing — Title Case is English-only.

**Never hardcode ALL CAPS in JSX.** Use CSS (a Tailwind `uppercase` / `text-transform: uppercase`) instead.

**Exceptions** (no Title Case): `<code>` content, technical URI placeholders, dynamic API response content.
