import type { ReactivateStaffFailure } from '../services/people'
import type { CancelInvitationFailure, ResendFailureReason } from '../services/invitations'
import type { FileDropzoneText } from '../components/ui/FileDropzone'
import type {
  ComplianceResult,
  DashboardStatKey,
  Permission,
  RequestType,
  SopFileType,
  TimelineEventType,
} from '../data/mock/types'
import type { SopDeleteErrorCode } from '../lib/mySops'
import type { OrganizationSort, OrganizationSortGroup } from '../lib/organization'
import type { StaffSort, StaffSortGroup } from '../lib/userAdmin'
import type { AdminSort, AdminSortGroup } from '../lib/adminAccess'
import type { SopStatus } from '../types/status'

/*
 * Shape of the landing page content.
 * Every language file (landing.en.ts now, landing.ar.ts later) implements
 * `LandingContent`, so components never contain hard-coded text.
 */

/** Icons are referenced by name; see `src/components/icons.ts` for the mapping. */
export type IconName =
  | 'governance'
  | 'compliance'
  | 'intelligence'
  | 'workflow'
  | 'regulatory'
  | 'organization'
  | 'hierarchy'
  | 'traceability'
  | 'dashboard'
  | 'requests'
  | 'sops'
  | 'departments'
  | 'employees'
  | 'signOut'
  | 'submitRequest'
  | 'mySops'
  | 'upload'
  | 'reviews'
  | 'admins'

export interface NavLink {
  label: string
  /** In-page anchor, e.g. `#about`. */
  href: string
}

export interface CallToAction {
  label: string
  href: string
}

export interface CardContent {
  icon: IconName
  title: string
  description: string
}

/** Sample data shown in the decorative dashboard preview in the hero. */
export interface DashboardPreviewContent {
  /** Name of the app window shown in the preview's title bar. */
  windowTitle: string
  sidebar: { icon: IconName; label: string; active?: boolean }[]
  signOut: { icon: IconName; label: string }
  greeting: string
  subtitle: string
  user: { name: string; initials: string; department: string }
  stats: { icon: IconName; value: string; label: string; caption: string }[]
  recentActivity: {
    title: string
    /** `status` is optional: items without one show no badge. */
    items: { title: string; meta: string; status?: string }[]
  }
  quickActions: {
    title: string
    items: { icon: IconName; label: string }[]
  }
}

export interface LandingContent {
  /** Browser tab title for the landing page. */
  pageTitle: string
  /** Visually hidden link that lets keyboard users jump past the navbar. */
  skipLink: string
  brand: {
    /** Alt text for the logo. */
    logoAlt: string
  }
  /**
   * "Request Hawkim" (an on-premise product: organizations request it, there's no
   * public sign-up). Every Request Hawkim link opens this email (see lib/mailto.ts).
   */
  request: {
    label: string
    email: string
    subject: string
    body: string
  }
  nav: {
    ariaLabel: string
    /** Product name shown beside the logo mark in the header. */
    brandName: string
    /** Accessible name of the header logo link, e.g. "Hawkim, home". */
    homeLinkLabel: string
    links: NavLink[]
    signIn: CallToAction
    openMenu: string
    closeMenu: string
  }
  hero: {
    /** Rendered one per line inside the page's single <h1>. */
    headlineLines: string[]
    subtitle: string
    /** The primary call to action is Request Hawkim (see `request`). */
    secondaryCta: CallToAction
    preview: DashboardPreviewContent
  }
  about: {
    eyebrow: string
    title: string
    description: string
    pillars: CardContent[]
  }
  features: {
    eyebrow: string
    title: string
    subtitle: string
    items: CardContent[]
  }
  mission: {
    /** Accessible name for the section (it has no visible heading). */
    ariaLabel: string
    statement: string
  }
  finalCta: {
    eyebrow: string
    title: string
    text: string
  }
  footer: {
    navAriaLabel: string
    links: NavLink[]
    copyright: string
    academicNote: string
  }
}

/* ---------- Authentication pages ---------- */

export interface LinkContent {
  label: string
  href: string
}

export interface SignInContent {
  /** Browser tab title. */
  pageTitle: string
  brand: {
    logoAlt: string
  }
  title: string
  email: { label: string; placeholder: string }
  password: { label: string; placeholder: string; showLabel: string; hideLabel: string }
  forgotPassword: LinkContent
  submit: { label: string; loadingLabel: string }
  errors: {
    emailRequired: string
    emailInvalid: string
    passwordRequired: string
  }
  /** Messages for the result returned by the auth service. */
  results: {
    invalidCredentials: string
    tooManyAttempts: string
    notConnected: string
    /** The account has no active profile (none was set up, or it was ended). */
    noAccess: string
    failed: string
  }
  /** "By signing in, you agree to our {terms} and {privacy}." */
  legal: {
    prefix: string
    terms: LinkContent
    conjunction: string
    privacy: LinkContent
    suffix: string
  }
}

/** The page behind "Forgot password?": passwords are reset by the project owner for now. */
export interface ProfileContent {
  /** Browser tab title. */
  pageTitle: string
  /** Browser tab title in the admin portal. */
  adminPageTitle: string
  title: string
  /** One line under the page heading. */
  subtitle: string
  /** Row labels; `password` is the last row, with the Change Password action. */
  fields: { name: string; email: string; phone: string; position: string; division: string; department: string; roles: string; password: string }
  /** Shown when a value isn't set. */
  none: string
  password: {
    /** Visible text of the action in the Password row. */
    change: string
    /** Its accessible name (contains the visible text). */
    changeLabel: string
    /** Shown on the page after changing it. */
    changed: string
    dialog: {
      title: string
      current: string
      next: string
      confirm: string
      /** Accessible names of the eye button while the password is hidden / visible. */
      show: string
      hide: string
      cancel: string
      save: string
      /** The save button while saving. */
      saving: string
      /** Accessible name of the × button. */
      close: string
      errors: {
        currentRequired: string
        currentIncorrect: string
        nextRequired: string
        /** On Save while the new password doesn't meet every rule in the checklist. */
        rulesNotMet: string
        confirmRequired: string
        mismatch: string
        sameAsCurrent: string
        /** The server refused the password as too weak. */
        weak: string
        /** The server refused it as one found in a data breach. */
        breached: string
        tooManyAttempts: string
        notConnected: string
        sessionEnded: string
        failed: string
      }
    }
  }
}

export interface ResetPasswordContent {
  /** Browser tab title. */
  pageTitle: string
  logoAlt: string
  title: string
  text: string
  passwordLabel: string
  confirmLabel: string
  showPassword: string
  hidePassword: string
  save: string
  errors: {
    passwordRequired: string
    /** On Save while the password doesn't meet every rule in the checklist. */
    passwordRulesNotMet: string
    confirmRequired: string
    mismatch: string
    /** The server refused the password as too weak. */
    weakPassword: string
    /** The server refused it as one found in a data breach. */
    breachedPassword: string
    samePassword: string
    tooManyAttempts: string
    notConnected: string
    failed: string
  }
  /** The link is missing, invalid or expired. */
  invalid: { title: string; text: string; /** Goes to the person's own profile (see profilePathFor). */ action: { label: string } }
  /** The link's invitation was cancelled by an Admin. */
  cancelled: { title: string; text: string; action: LinkContent }
  /** `signInAgain`: after a Forgot password reset (signs out of the recovery session, then opens Sign In). */
  saved: { title: string; text: string; dashboard: LinkContent; signIn: LinkContent; signInAgain: LinkContent }
}

/** The password rules checklist under a new password (components/ui/NewPasswordFields.tsx). */
export interface PasswordRulesContent {
  /** Accessible name of the list of rules. */
  listLabel: string
  /** One line per rule (lib/newPassword.ts); `{min}` is the shortest password allowed. */
  rules: { length: string; upper: string; lower: string; number: string; special: string }
  /** Under the confirmation field. */
  match: string
  /** Read before each rule by screen readers: met, not met, and not met yet (nothing typed in that field). */
  status: { met: string; notMet: string; notYet: string }
  /** What the live region says for each rule that changed after typing pauses; `{status}` and `{rule}` are replaced. */
  announcement: string
}

export interface ForgotPasswordContent {
  /** Browser tab title. */
  pageTitle: string
  logoAlt: string
  title: string
  text: string
  emailLabel: string
  submit: string
  backLink: LinkContent
  errors: { emailRequired: string; emailInvalid: string; tooManyAttempts: string; notConnected: string; failed: string }
  /** Shown after the request; `{email}` is the address entered. Same text whether or not an account exists. */
  sent: { title: string; text: string }
}

/* ---------- Not Found page ---------- */

export interface NotFoundContent {
  /** Browser tab title. */
  pageTitle: string
  logoAlt: string
  title: string
  text: string
  homeLink: LinkContent
}

/* ---------- Signed-in app: shell (sidebar + top bar) ---------- */

export interface AppNavItem {
  label: string
  /** Route path, e.g. `/dashboard`. */
  href: string
  icon: IconName
  /** Also show the item as active on pages below it (e.g. /requests/new under /requests). */
  matchSubpaths?: boolean
  /**
   * Only shown to users with this permission (e.g. 'author'), or any of several
   * (e.g. reviewer or approver); everyone sees items without one.
   */
  permission?: Permission | Permission[]
}

/**
 * A collapsible group of sidebar links (e.g. Manage Organization in the admin portal). It is not a
 * page: the header only opens and closes the list, which opens by itself on any of its pages.
 */
export interface AppNavGroup {
  /** A stable key, also used for the ids that tie the header to its list. */
  id: string
  label: string
  icon: IconName
  children: AppNavItem[]
}

/** A sidebar entry: a link, or a group of links. */
export type SidebarNavEntry = AppNavItem | AppNavGroup

/** The sidebar's content (employee app and admin portal). */
export interface SidebarContent {
  /** Product name shown as text next to the logo mark in the sidebar. */
  brandName: string
  homeHref: string
  /** Accessible name of the sidebar logo link. */
  homeLinkLabel: string
  navAriaLabel: string
  nav: SidebarNavEntry[]
  signOut: AppNavItem
  closeMenu: string
  /** Accessible name of the signed-in user's role badges beside the product name. */
  rolesLabel: string
}

export interface AppShellContent extends SidebarContent {
  /** The employee app has no groups. */
  nav: AppNavItem[]
  /** Visually hidden link that lets keyboard users jump past the navigation. */
  skipLink: string
  /** Accessible name of the sidebar logo link in a read-only department (it opens the SOP Directory). */
  homeLinkLabelReadOnly: string
  openMenu: string
  /** Accessible name of the mobile navigation drawer. */
  drawerLabel: string
  /** Accessible text of the My Reviews to-do count; `{count}` is replaced. */
  reviewsToDoLabel: string
  /** The avatar's link; `label` is its accessible name and `{name}` is the signed-in user. */
  profileLink: LinkContent
  /** Between the user's department and position under their name in the top bar; hidden from screen readers. */
  positionSeparator: string
  departmentSwitcher: {
    /** Label before the department name (visible in the drawer, screen-reader only in the top bar). */
    label: string
    /** Accessible name of the published-directory menu. */
    menuLabel: string
    readOnly: string
  }
}

/* ---------- Signed-in app: dashboard ---------- */

export interface DashboardContent {
  /** Browser tab title. */
  pageTitle: string
  /** Greeting by local time of day; `{name}` is replaced with the user's first name. */
  greetings: { morning: string; afternoon: string; evening: string }
  /** `{department}` is replaced with the active department's name. */
  subtitle: string
  /** Label, sublabel and icon for each statistic (values come from the data). */
  stats: Record<DashboardStatKey, { label: string; sublabel: string; icon: IconName }>
  recentActivity: {
    title: string
    /** No activity yet. */
    empty: string
    /** Under a minute ago. */
    justNow: string
    /** One line per kind of action; `{title}` (SOP or request title) and `{version}` are replaced. */
    messages: {
      sopAdded: string
      versionUploaded: string
      submitted: string
      resubmitted: string
      reviewCompleted: string
      reviewAccepted: string
      reviewDeclined: string
      returned: string
      approved: string
      coAuthorAdded: string
      requestSent: string
      requestApproved: string
      requestRejected: string
    }
  }
  quickActions: {
    title: string
    primary: AppNavItem
    secondary: AppNavItem[]
  }
}

/* ---------- Signed-in app: SOPs list ---------- */

export type SopTabKey = 'all' | 'recent'

export interface SopsContent {
  /** Browser tab title. */
  pageTitle: string
  /** Browser tab title in the admin portal. */
  adminPageTitle: string
  title: string
  /** Under the title, for everyone but the System Admin (their department's SOPs and those they worked on); `{department}` is their department. */
  subtitle: string
  /** Under the title, for the System Admin (every published SOP). */
  adminSubtitle: string
  /** Accessible name of the tab list. */
  tabsLabel: string
  tabs: Record<SopTabKey, string>
  filters: {
    label: string
    searchLabel: string
    searchPlaceholder: string
    sortLabel: string
    sortNewest: string
    sortOldest: string
    clear: string
    empty: string
    /** The result count in the tabs row: one SOP, or `{count}` of them. */
    countOne: string
    count: string
  }
  viewToggle: { label: string; grid: string; list: string }
  /** Column headings for the list view. */
  columns: { code: string; title: string; department: string; version: string; lastUpdated: string }
  /** `{version}` is replaced with the version number, e.g. "v3". */
  versionTemplate: string
  /** Shown when the list is empty. */
  empty: string
  /** An administrator's empty directory (every department). */
  adminEmpty: string
  /** An empty Recently Published tab. */
  recentEmpty: string
  /** Under the result count on the Recently Published tab; `{count}` is the number of months. */
  recentNote: string
  /** SOP detail page ("/sops/:id"). */
  detail: SopDetailContent
}

export interface SopDetailContent {
  fileFailed: string
  /** Under the title; `{division}`, `{department}` and `{date}` are replaced, " · " separates the parts. */
  subtitle: string
  /** The same for a department without a division. */
  subtitleNoDivision: string
  /** `{title}` is replaced, e.g. "Data Integrity | Hawkim". */
  pageTitle: string
  /** The same in the admin portal. */
  adminPageTitle: string
  back: LinkContent
  exportPdf: string
  descriptionTitle: string
  /** Accessible title of the embedded viewer; `{title}` is replaced. */
  viewerTitle: string
  /** Shown when the browser can't display PDFs inline (common on phones). */
  fallback: { text: string; openPdf: string; newTabHint: string }
  /** A Word file: shown in the browser; `viewerTitle` names the preview (`{title}` is replaced). */
  docx: { download: string; viewerTitle: string }
  /** Shown when a published SOP has no file available yet. */
  noFile: string
  /** `{department}` is replaced with the department name. */
  /** `adminText`: the same in the admin portal, where there is no Request Access. */
  /** An SOP the user may not open: `text` for everyone but the System Admin, `adminText` (`{department}`) for them. */
  noAccess: { title: string; text: string; adminText: string }
}

/* ---------- Signed-in app: requests ---------- */

export interface SubmitRequestContent {
  /** Browser tab title. */
  pageTitle: string
  /** Back to My Requests, above the title. */
  back: LinkContent
  title: string
  subtitle: string
  fields: {
    type: { label: string; placeholder: string }
    department: { label: string; placeholder: string }
    title: { label: string; placeholder: string }
    description: { label: string; placeholder: string; /** `{count}` and `{max}` are replaced. */ counter: string }
    attachments: {
      label: string
      optionalTag: string
      hint: string
      dropPrompt: string
      browse: string
      remove: string
      typeError: string
      sizeError: string
    }
  }
  errors: {
    typeRequired: string
    departmentRequired: string
    titleRequired: string
    descriptionRequired: string
    /** A saved request type (Regulatory Guideline Addition) couldn't be sent. */
    saveFailed: string
  }
  /**
   * Regulatory Guideline Addition, opened from an SOP's Check Compliance: the title and description it starts
   * with (both can be changed), and the way back to that SOP. `{title}` is the SOP's title.
   */
  guidelinePrefill: { title: string; description: string; descriptionForSop: string; backToSop: string }
  cancel: LinkContent
  /** Where Cancel goes in a read-only department (My Requests is hidden there). */
  readOnlyCancelHref: string
  submit: { label: string; loadingLabel: string }
  confirmation: {
    title: string
    text: string
    viewRequests: LinkContent
    submitAnother: string
  }
}

export type RequestTabKey = 'all' | 'pending' | 'approved' | 'rejected'

export interface MyRequestsContent {
  /** Browser tab title. */
  pageTitle: string
  title: string
  subtitle: string
  newRequest: LinkContent
  /** Accessible name of the tab list. */
  tabsLabel: string
  tabs: Record<RequestTabKey, string>
  cancelButton: string
  cancelDialog: { title: string; text: string; keep: string; confirm: string }
  /** Announced to screen readers after a request is cancelled. */
  cancelledAnnouncement: string
  /** A saved request couldn't be cancelled. */
  cancelFailed: string
  /** Shown when a tab has no requests. */
  empty: string
  /** While the saved requests are read, instead of the empty message. */
  loading: string
  /** The saved requests couldn't be read (the others are still listed). */
  loadFailed: { text: string; retry: string }
}

export interface RequestsContent {
  /** Display label for each request type. */
  types: Record<RequestType, string>
  submit: SubmitRequestContent
  myRequests: MyRequestsContent
}

/* ---------- Searchable people picker ---------- */

/** Author-facing internal review request form; backend-dependent limits remain explicit. */
export interface InternalReviewSubmitContent {
  title: string
  addIntro: string
  versionIntro: string
  department: string
  division: string
  /** The searchable Division and Department lists. */
  divisionPicker: { placeholder: string; toggle: string; noMatches: string }
  departmentPicker: { placeholder: string; toggle: string; noMatches: string }
  reviewers: string
  reviewerSearch: PeoplePickerContent
  reviewerRequired: string
  /** Shown under Reviewers while no department is chosen. */
  chooseDepartment: string
  /** `{department}` is the SOP's department. */
  homeFirst: string
  /** Shown under Division or Department when another one is chosen for the SOP's first review. */
  firstReviewHome: string
  firstSendHome: string
  mustFinish: string
  noneEligible: string
  duration: string
  /** `{count}` is replaced with the working days the reviewer has to accept. */
  durationHelp: string
  durationWorkingDays: string
  durationInvalid: string
  /** The latest the review can be due (the reviewer accepts on the last day); `{date}` is replaced. */
  durationDueDate: string
  /** `{count}` is replaced. */
  durationLong: string
  note: string
  noteServiceLimit: string
  confirm: string
  confirmLong: string
  cancel: string
}

/** The picker's own text (each form gives its label, hint and errors). */
export interface PeoplePickerContent {
  placeholder: string
  /** Shown when nothing matches the search. */
  noMatches: string
  /** Accessible name of the chip list; `{label}` is the field label. */
  selected: string
  /** Accessible name of a chip's remove button; `{name}` is replaced. */
  remove: string
  /** Announced to screen readers; `{name}` is replaced. */
  added: string
  removed: string
  /** Accessible name of the chevron button that opens the list. */
  toggle: string
}

/* ---------- Author: My SOPs and Upload SOP ---------- */

export interface MySopsContent {
  /** Browser tab title. */
  pageTitle: string
  title: string
  /** `{department}` is replaced with the active department's name. */
  subtitle: string
  upload: LinkContent
  /** `{version}` is replaced, e.g. "v1". */
  versionTemplate: string
  /** Shown when a tab has no SOPs. */
  empty: string
  /** Announced after a successful upload. */
  uploadedMessage: string
  /** Label on SOPs the user co-authors. */
  coAuthorLabel: string
  mainAuthorLabel: string
  /** The table view: its accessible name and column headings. */
  tableLabel: string
  columns: { title: string; role: string; status: string; version: string; lastUpdated: string; delete: string }
  tabsLabel: string
  tabs: { new: string; progress: string; completed: string }
  viewToggle: { label: string; grid: string; list: string }
  filters: {
    label: string
    searchLabel: string
    searchPlaceholder: string
    /** The empty list when only a search is typed. */
    noSearchResults: string
    /** The Sort field: each order's label, listed under its group's heading. */
    sort: {
      label: string
      options: { newest: string; oldest: string; 'title-asc': string; 'title-desc': string }
      groups: { lastUpdated: string; title: string }
    }
    roleLabel: string
    allRoles: string
    clear: string
    oneResult: string
    results: string
    empty: string
  }
  /** On SOPs last checked against an older GVP version. */
  recheckLabel: string
  /** Deleting an SOP (main author, New SOPs and In Progress). */
  deleteSop: {
    /** Accessible name of the trash button: '{title}' is the SOP's title. */
    buttonLabel: string
    /** Dialog title: '{title}'. */
    title: string
    /**
     * The reasons shown as bullets, those that apply in this order: a compliance check is running (on the SOP, or on
     * the version when deleting the last version), the last version, the SOP is in review (its review requests are
     * withdrawn and the reviewers see the justification), what is deleted, and that it can't be undone.
     */
    reasons: {
      checkRunning: string
      checkRunningVersion: string
      lastVersion: string
      inReview: string
      deleted: string
      permanent: string
    }
    justificationLabel: string
    justificationRequired: string
    cancel: string
    confirm: string
    deleting: string
    /** Announced after a delete: '{title}'. */
    deleted: string
    /** Why the delete was refused, per refusal code. */
    errors: Record<SopDeleteErrorCode, string>
    /** Deleting the last version from the SOP page: the dialog title ('{version}'). */
    lastVersionTitle: string
  }
}

export interface UploadSopContent {
  /** Browser tab title. */
  pageTitle: string
  /** Back to My SOPs, above the title (goes where Cancel goes). */
  back: LinkContent
  title: string
  /** `{department}` is replaced with the active department's name. */
  subtitle: string
  fields: {
    title: { label: string; placeholder: string; hint: string; /** `{count}` and `{max}` are replaced. */ counter: string }
    /** `none` is shown when the department has no division. */
    division: { label: string; none: string }
    department: { label: string }
    /** Today's date in Riyadh, shown only. */
    addedOn: { label: string }
    file: {
      label: string
      /** Read by screen readers only (a red asterisk is shown). */
      requiredTag: string
      hint: string
      dropPrompt: string
      browse: string
      remove: string
      typeError: string
      sizeError: string
    }
    description: { label: string; placeholder: string; /** `{count}` and `{max}` are replaced. */ counter: string }
  }
  errors: {
    titleRequired: string
    titleTooLong: string
    /** Another SOP of the organization already has the title. */
    titleTaken: string
    fileRequired: string
    /** The file couldn't be added or the SOP couldn't be saved. */
    saveFailed: string
  }
  cancel: LinkContent
  submit: { label: string; loadingLabel: string }
}

/* ---------- Author: SOP workflow page ---------- */

/** Text for a single-file picker (FileDropzone) used in workflow dialogs. */
export interface SopFileFieldContent {
  label: string
  /** Read by screen readers only (a red asterisk is shown). */
  requiredTag: string
  hint: string
  dropPrompt: string
  browse: string
  remove: string
  typeError: string
  sizeError: string
}

export interface SopWorkflowContent {
  /** `{title}` is replaced, e.g. "Data Integrity | Hawkim". */
  pageTitle: string
  back: LinkContent
  versionTemplate: string
  /** `{date}` is replaced. */
  lastUpdatedTemplate: string
  departmentLabel: string
  /** The SOP description under the header; the main author can edit it until the SOP is published. */
  description: {
    /** Accessible name and tooltip of the pencil button. */
    edit: string
    /** Label of the textarea while editing. */
    label: string
    /** `{count}` and `{max}` are replaced. */
    counter: string
    save: string
    cancel: string
    failed: string
  }
  /**
   * The SOP Details card under Workflow status: Title, Description, Division, Department and Date Added. The main
   * author edits Title and Description in a dialog until the SOP is published; the rest is read-only.
   */
  details: {
    title: string
    /** The Edit button (opens the dialog). */
    edit: string
    fields: { title: string; description: string; division: string; department: string; dateAdded: string }
    /** An empty value (e.g. no description). */
    notProvided: string
    dialog: {
      title: string
      description: string
      /** `{count}` and `{max}` are replaced. */
      counter: string
      titleHint: string
      save: string
      saving: string
      cancel: string
      errors: { titleRequired: string; titleTooLong: string; titleTaken: string; descriptionTooLong: string }
      /** The save failed; what was typed stays in the dialog. */
      failed: string
    }
    /** Announced after saving. */
    saved: string
  }
  roles: { reviewer: string; approver: string; author: string; coAuthor: string; system: string }
  reviewerDeadline: {
    due: string
    noDeadline: string
    assignedOneDay: string
    assignedDays: string
    assignedDuration: string
    remainingDuration: string
    lessThanSecond: string
    allocationUnknown: string
    remainingOneDay: string
    remainingDays: string
    dueToday: string
    overdue: string
    current: string
    active: string
    waiting: string
  }
  tracker: {
    label: string
    steps: { draft: string; 'in-review': string; 'in-approval': string; approved: string; published: string }
    returned: string
    /** Screen-reader state of each step. */
    srCompleted: string
    srCurrent: string
    srReturned: string
    /** Screen-reader state after each step's label in the coloured steps (the SOP page). */
    srStates: { completed: string; current: string; inProgress: string; returned: string; notReached: string }
    /** Under In Review / In Approval while open; `{date}` is replaced. */
    due: string
    overdue: string
    assignee: {
      title: string
      titlePlural: string
      reviewPending: string
      approvalPending: string
      revisionsPending: string
      publicationPending: string
      assignedOneDay: string
      assignedDays: string
    }
  }
  people: {
    title: string
    author: string
    coAuthors: string
    reviewers: string
    approvers: string
    /** After the current user's name. */
    you: string
    noCoAuthors: string
    /** Reviewers and approvers before the first submission. */
    notAssigned: string
    /** The author's workflow page: the Authors section. */
    authorsTitle: string
    mainAuthor: string
    addAuthor: string
    /** Accessible name and tooltip of the Remove icon button; `{name}` is replaced. */
    removeLabel: string
    decisions: { pending: string; completed: string; approved: string; returned: string; cancelled: string }
  }
  file: {
    types: Record<SopFileType, string>
    /** Published SOPs: a link to the SOP in the directory (in SOP history). */
    viewInDirectory: string
  }
  /** SOP history: every version, with Preview, Download and Delete. */
  history: {
    title: string
    columns: { version: string; author: string; date: string; preview: string; download: string; delete: string }
    /** Marks the current version. */
    current: string
    /** Author of the versions the signed-in user uploaded. */
    you: string
    /** Accessible names and tooltips; `{version}` is replaced. */
    previewLabel: string
    downloadLabel: string
    deleteLabel: string
    /** Why Preview / Download aren't available: a Word file can't be previewed; the file isn't available (a sample, or no access). */
    unavailable: { demo: string }
    /**
     * Why Delete isn't available: by the SOP's status (only Draft and Returned allow it; the last version follows
     * deleting the SOP), not the user's version (`{name}` is the main author), or previously submitted.
     */
    deleteBlocked: {
      status: Record<Exclude<SopStatus, 'draft' | 'returned'>, string>
      'not-uploader': string
      'submitted-version': string
    }
    upload: string
    /** Why Add SOP (a new version) isn't available, and why one was refused: a compliance check of the SOP is running. */
    uploadCheckRunning: string
    check: string
    /**
     * Why the compliance check isn't available: In Review or In Approval (it's hidden once
     * Approved or Published), or not the current version's uploader (`{name}` is the main author).
     */
    checkBlocked: { status: Record<'in-review' | 'in-approval', string>; 'not-uploader': string }
    /** Why the check isn't available once it has completed for this version and the current GVP version. */
    checkCompleted: string
    /** Preview dialog: `{title}` and `{version}` are replaced. */
    previewTitle: string
    /** The preview dialog's header line: `{file}` (the file's original name), `{date}` (when the version was added) and `{name}` (who added it). */
    previewMeta: string
    /** The same when the uploader isn't known. */
    previewMetaNoUploader: string
    /** Accessible name of the embedded viewer; `{title}` and `{version}` are replaced. */
    viewerTitle: string
    /** The same, for a Word file's preview. */
    docxViewerTitle: string
    close: string
    fallback: { text: string; openPdf: string; newTabHint: string }
  }
  /** Buttons on the Review timeline. */
  actions: {
    /** The button that opens Submit for review (Draft), or Resubmit for review once Returned. */
    submit: string
    resubmit: string
    response: string
    resubmitHint: string
    /** Shown to co-authors; `{name}` is the main author. */
    authorOnly: string
    /** Why Submit / Resubmit is disabled: the check is running, or there's no completed check. */
    checkWaiting: string
    checkNeeded: string
    /** The completed check used an older GVP version; `{version}` is the current one. */
    checkCurrentNeeded: string
    /** Tooltip of Add Reviewers while the current version still needs its compliance check (any of the three reasons above). */
    checkBeforeReviewers: string
  }
  comments: {
    title: string
    empty: string
    /** `{version}` is replaced. */
    versionHeading: string
    /** PBI 33: the section header's reply to everyone, and the reply under one reviewer's comments (`{name}`). */
    replyAll: string
    reply: string
    replyTo: string
  }
  timeline: {
    title: string
    columns: { action: string; by: string; to: string; date: string; version: string; comment: string; preview: string }
    /** Screen-reader text of an empty cell. */
    none: string
    /** A removal's or decline's reason, behind the Preview eye on the author's page; `{name}` is the reviewer. */
    reason: {
      view: { 'reviewer-removed': string; 'review-declined': string }
      title: { 'reviewer-removed': string; 'review-declined': string }
    }
    viewMore: string
    viewLess: string
    events: Record<TimelineEventType, string>
    /** review-deadline-changed: `{old}` and `{new}` are the dates, or noDeadline. */
    deadlineChange: string
    noDeadline: string
    /** review-duration-changed: `{old}` and `{new}` are durations (durationDays, durationDay) or noDuration. */
    durationChange: string
    /** `{count}` is replaced. */
    durationDays: string
    durationDay: string
    noDuration: string
    /** Label for stage-due-date-set events, by stage. */
    stageDue: { review: string; approval: string }
    /** `{date}` is replaced. */
    due: string
    /** For co-author events; `{name}` is replaced. */
    subject: string
    /** For routed events: the new reviewer's department; `{name}` is replaced. */
    department: string
  }
  dialogs: {
    cancel: string
    fileField: SopFileFieldContent
    fileRequired: string
    /** The new version's file couldn't be uploaded or saved. */
    uploadFailed: string
    submit: {
      title: string
      /**
       * Optional review due date. `help` is always shown under it; once a date is picked,
       * the time given and the deadline: the end of that day (`{date}` is replaced in both; `{count}` in `days`).
       */
      reviewDate: { label: string; help: string; duration: string }
      /** `{count}` and `{max}` are replaced in the counter. */
      note: { label: string; placeholder: string; counter: string }
      /**
       * `dateInvalid`: `{min}` and `{max}` are the allowed dates. `submitFailed`: the store
       * refused the submission for a reason the dialog can't show (e.g. data changed meanwhile).
       */
      errors: { dateInvalid: string; submitFailed: string }
      confirm: string
    }
    /** `{version}` is the number the upload becomes. */
    newVersion: { title: string; description: string; confirm: string }
    /** `{version}` is replaced; `currentNote` (deleting the current version) also has `{previous}`. */
    deleteVersion: {
      title: string
      description: string
      currentNote: string
      keep: string
      confirm: string
      /** A compliance check is running on the version: the first bullet says deleting it stops the check. */
      checkRunning: string
      /** Ends the what-is-removed bullet. */
      permanent: string
    }
    addCoAuthors: {
      title: string
      description: string
      /** The search field's name, for screen readers only. */
      label: string
      required: string
      /** The co-authors couldn't be saved. */
      failed: string
      confirm: string
    }
    /** `{name}` is replaced in the description. */
    removeCoAuthor: { title: string; description: string; keep: string; confirm: string }
    /** `{names}` (the recipients) is replaced in the description; `{count}` and `{max}` in the counter. */
    /** `failed`: the response couldn't be saved. */
    response: { title: string; description: string; label: string; required: string; failed: string; unavailable: string; counter: string; confirm: string }
    /**
     * Resubmit for review. Its date and comments fields use the `submit` texts.
     * `failed`: the store refused the resubmission.
     */
    resubmit: {
      title: string
      failed: string
      confirm: string
    }
  }
  /** Announced after each action. */
  messages: {
    submitted: string
    newVersion: string
    /** `{version}` is replaced. */
    versionDeleted: string
    /** `{version}` is replaced. */
    deleteFailed: string
    /** A file couldn't be opened or downloaded. */
    fileFailed: string
    resubmitted: string
    coAuthorsAdded: string
    descriptionUpdated: string
    /** `{name}` is replaced. */
    coAuthorRemoved: string
    /** `{name}` is replaced. */
    coAuthorRemoveFailed: string
    checkStarted: string
    /** The check couldn't be started. */
    checkStartFailed: string
    checkAlreadyRunning: string
    checkNotAllowed: string
    checkWrongStatus: string
    checkNotRequired: string
    checkNoGuideline: string
    checkNoConnection: string
    /** The database refused the check: this version already has a completed one. */
    checkAlreadyCompleted: string
    responseSent: string
  }
}

/* ---------- Author: compliance checks ---------- */

export interface ComplianceContent {
  /** Label of each result (always shown as text on the badges). */
  results: Record<ComplianceResult, string>
  sampleBanner: string
  /** `{count}` and `{total}` are replaced. */
  summary: string
  /** Accessible name of the list of counts. */
  countsLabel: string
  /** `{name}` and `{version}` are replaced. */
  /** An SOP version as shown, e.g. "v3"; `{version}` is replaced. */
  versionLabel: string
  guideline: string
  details: { checked: string; version: string }
  card: {
    title: string
    /** `{version}` is the guideline version. */
    running: string
    /** Under `running`: how long it can take, that the result appears on this card, and that they can leave the page. */
    sharedService: string
    /** Announced when a running check ends. */
    completed: string
    failed: string
    /** The current version has no check yet; `{version}` is the SOP version. */
    notChecked: string
    viewReport: string
    /** The SOP's newest check used an older GVP version (PBI 29). `{checked}` and `{current}` are replaced. */
    recheck: { badge: string; note: string }
    /** The GVP version compliance checks use, in one row before the card's text (authors' view). */
    guideline: {
      /** Under its title; `{issued}` and `{added}` are the dates. */
      dates: string
      /** Above the View (eye) button, styled like the SOP History table's action headings. */
      preview: string
      /** In that row's place while the organization has no current guideline. */
      none: string
    }
  }
  /** The authors' read-only page of that GVP version, from the card's View button. */
  guidelinePage: {
    /** `{name}` is the version's name (e.g. "GVP Version 4.0"), `{title}` the SOP's title. */
    pageTitle: string
    /** Back to the SOP; `{title}` is its title. */
    back: string
    /** The organization has no current guideline (a link kept from before, or typed). */
    empty: { title: string; text: string }
  }
  /**
   * Check Compliance while the organization has no current guideline: a dialog that says why, by what
   * guideline_availability() reports ('error': it couldn't be read). No check is started.
   */
  unavailable: {
    none: { title: string; text: string }
    processing: { title: string; text: string }
    failed: { title: string; text: string }
    unpublished: { title: string; text: string }
    cancelled: { title: string; text: string }
    error: { title: string; text: string }
    request: string
    cancel: string
    ok: string
  }
  /** The compliance report page ("/my-sops/:id/compliance"), laid out as a formal report. */
  report: {
    /** `{title}` is replaced. */
    pageTitle: string
    /** Document title while printing (the default PDF file name); `{title}` and `{version}` are replaced. */
    printTitle: string
    /** `{title}` is replaced. */
    back: string
    title: string
    download: string
    /** Selector shown when reports exist for several versions; `{version}` is replaced. */
    versionSelect: { label: string; option: string; current: string }
    header: {
      /** Visually hidden heading of the report details. */
      title: string
      sop: string
      version: string
      author: string
      coAuthors: string
      department: string
      checked: string
      guideline: string
      /** Who ran the check (the uploader, or who pressed Check). */
      runBy: string
    }
    summary: {
      title: string
      /** `{score}` is replaced, e.g. "40%". */
      score: string
      /** How the score is worked out, beside the ring. */
      scoreNote: string
      /** Text alternative of the score ring; `{score}`, `{count}` and `{total}` are replaced. */
      ringLabel: string
      /** Under the percentage in the ring. */
      ringCaption: string
      /** Shown on the review page next to the score (not in the report). */
      verdicts: Record<'fully-compliant' | 'needs-improvement' | 'action-required', string>
      /** Accessible name of the metric tiles. */
      tilesLabel: string
    }
    /** The GVP requirement passages the check assessed (those with at least one finding). */
    requirements: {
      title: string
      description: string
      tableLabel: string
      columns: { id: string; module: string; section: string; title: string; page: string; summary: string }
      /** `{page}` is replaced. */
      page: string
      /** An unknown value (e.g. a page). */
      none: string
      /** The button under a long summary; `toggleLabel` (`{id}` replaced) is added to its accessible name. */
      showMore: string
      showLess: string
      toggleLabel: string
    }
    /** The SOP procedures the compliance service extracted from the checked version's file. */
    procedures: {
      title: string
      description: string
      tableLabel: string
      columns: { number: string; section: string; page: string; text: string }
      /** In the table and on the phone cards; `{page}` is replaced. */
      page: string
      pageCard: string
      /** No heading or page. */
      none: string
      /** The button under a long text; `toggleLabel` (`{number}` replaced) is added to its accessible name. */
      showMore: string
      showLess: string
      toggleLabel: string
      /** Instead of the table: a sample check; a check with no procedures recorded. */
      sample: string
      unavailable: string
      /** While they're read; `failed` and `retry` when they couldn't be. */
      loading: string
      failed: string
      retry: string
    }
    overview: {
      title: string
      /**
       * Under the title: how many SOP procedures were checked. `one` and `other` (`{count}` is
       * replaced) when the compliance service recorded it; `unknown` otherwise (sample results).
       */
      procedures: { one: string; other: string; unknown: string }
      /** The accessible name of the table and of the phone list. */
      tableLabel: string
      findingId: string
      requirementTitle: string
      requirementReference: string
      result: string
      /** The reference under the title in the phone list; `{reference}` is replaced. */
      referenceLine: string
      /** A requirement with no title of its own. */
      none: string
    }
    findings: {
      title: string
      tabsLabel: string
      tabs: Record<'all' | ComplianceResult, string>
      needsAttention: string
      compliant: string
      /** Heading of each finding; `{number}` is replaced. */
      heading: string
      /** Labels of the requirement's Module, Section and Page lines (Section and Page also label the SOP Reference's lines). */
      module: string
      section: string
      page: string
      /** A missing Module, Section or Page. */
      none: string
      /** Heading above the requirement's Module, Section and Page lines. */
      requirementReference: string
      /** Heading above the requirement text. */
      requirement: string
      /** Heading above the SOP's Section and Page lines. */
      sopReference: string
      /** Between a section and its page when the SOP Reference has several sections. */
      lineSeparator: string
      /** The Section line of a step without a numbered SOP section. */
      noSectionNumberValue: string
      /** Label of a quote when the SOP Procedure Text has several; `{section}` is replaced (e.g. "5-4-1"). */
      stepSection: string
      /** The same for a step without a numbered SOP section. */
      noSectionNumber: string
      noSopReference: string
      /** Heading above the SOP sentences the result is based on. */
      sopText: string
      justification: string
      /** No findings in the selected tab. */
      empty: string
    }
    /** A new check is running for the shown (current) version; `{version}` is replaced. */
    outOfDate: string
    /** The report used an older GVP version; `{checked}` and `{current}` are replaced. */
    olderGuideline: string
    /** The selected version has no completed report; `{version}` is replaced. */
    running: string
    failed: string
    none: string
  }
}

/* ---------- Development only: workflow demo controls ---------- */

/** Text for the demo panel (never part of the production build). */
export interface WorkflowDemoContent {
  title: string
  note: string
  noActions: string
  /** Per-person buttons; `{name}` is replaced. */
  buttons: {
    completeReview: string
    returnWithComment: string
    approve: string
    publish: string
    /** Shifts the stored due dates back, as if time had passed. */
    clockForward: string
  }
  /** Checkbox: the next compliance check started fails instead of completing. */
  failNextCheck: string
  commentDialog: {
    title: string
    /** `{name}` and `{permission}` are replaced. */
    description: string
    label: string
    placeholder: string
    required: string
    confirm: string
    cancel: string
  }
  /** `{name}` is replaced where it appears. */
  messages: {
    reviewCompleted: string
    returned: string
    approved: string
    published: string
    clockForward: string
  }
}

/* ---------- Users (shared by the employee screens and the admin portal) ---------- */

export interface UsersContent {
  /** Name of each permission (badges, filters, checkboxes). */
  permissions: Record<Permission, string>
  /** A deleted user's name on SOP history; `{name}` is replaced. */
  deletedName: string
}

/* ---------- Loading state (while a page's code loads) ---------- */

export interface LoadingContent {
  label: string
}

/* ---------- App-wide screens (connection to the backend) ---------- */

export interface SystemContent {
  logoAlt: string
  /** frontend/.env.local is missing, incomplete, or uses the secret key. */
  notConfigured: {
    pageTitle: string
    title: string
    missing: string
    /** The URL has a path (e.g. /rest/v1/) or isn't a valid address. */
    urlFormat: string
    secretKey: string
  }
  /** The people or departments couldn't be loaded after sign-in. */
  loadFailed: {
    pageTitle: string
    title: string
    text: string
    retry: string
  }
}

/* ---------- Notifications (bell in the employee top bar) ---------- */

export interface NotificationsContent {
  bellLabel: string
  /** `{count}` is replaced. */
  bellLabelUnread: string
  title: string
  markAllRead: string
  empty: string
  /** Visually hidden next to the unread dot. */
  unread: string
  /** Relative time under a minute. */
  justNow: string
  /** `{name}`, `{title}`, `{version}`, `{day}`, `{reason}` and `{department}` are replaced. */
  texts: {
    submitted: string
    resubmitted: string
    routed: string
    handoff: string
    resent: string
    internalReviewCompleted: string
    /** Internal review requests ({name}: the reviewer, or the author for a removal). */
    reviewDeclined: string
    /** sopDeleted: to the reviewer, when the main author deleted the SOP in review; {reason} is the justification. */
    reviewWithdrawn: { author: string; reviewer: string; sopDeleted: string }
    reviewExpired: { author: string; reviewer: string }
    reviewerRemoved: string
    /** To a reviewer who can no longer read the SOP, so no name is shown. */
    reviewerRemovedClosed: string
    reviewCompleted: string
    reviewReturned: string
    reviewOverdue: string
    assignedApproval: string
    readyToPublish: string
    returned: string
    approved: string
    published: string
    response: string
    /** `{date}` is the new deadline. */
    reviewDeadlineChanged: string
    /** `{days}` is the new duration. */
    reviewDurationChanged: string
    /** PBI 31: a reviewer asked for a later review deadline (`{date}`); to the main author and co-authors. */
    reviewExtensionRequested: string
    /** The main author rejected my extension request to `{date}`; `{reason}` is their justification. */
    reviewExtensionRejected: string
    /** `response`: a reviewer's reminder to accept or decline before the request expires. */
    dueSoon: { review: string; response: string; approval: string }
    days: { today: string; tomorrow: string }
    overdue: { review: string; approval: string }
    accessRequest: { approved: string; rejected: string }
    request: { approved: string; rejected: string }
  }
  /**
   * Admins' expired-invitation notifications and their Resend invitation button. `{name}`, `{email}` and
   * `{date}` (when the link expired) are replaced; `failures` are the reasons Resend didn't send.
   */
  invitations: {
    expired: string
    resend: string
    /** The button's accessible name. */
    resendLabel: string
    sending: string
    sent: string
    failures: Record<ResendFailureReason, string>
  }
}

/* ---------- Reviews (reviewer and approver) ---------- */

export type ReviewTabKey = 'todo' | 'waiting' | 'done'

export interface ReviewsContent {
  list: {
    pageTitle: string
    title: string
    subtitle: string
    tabsLabel: string
    tabs: Record<ReviewTabKey, string>
    empty: Record<ReviewTabKey, string>
    reviewerTabs: { incoming: string; active: string; completed: string }
    reviewerEmpty: { incoming: string; active: string; completed: string }
    approvalsTitle: string
    approvalsDescription: string
    approvalTabsLabel: string
    approvalListLabel: string
    reviewerListLabel: string
    /** The two lists' page controls, named apart (both can be on the page). */
    reviewerPaginationLabel: string
    approvalPaginationLabel: string
    waiting: string
    closed: string
    decisions: Record<string, string>
    version: string
    updated: string
    view: { label: string; grid: string; list: string }
    /** Accessible name of the list. */
    listLabel: string
    /** `{name}` is replaced. */
    author: string
    /** `{permission}` is replaced. */
    yourRole: string
    roles: { reviewer: string; approver: string }
    needs: { review: string; approval: string; publish: string }
    /** `{date}` is replaced. */
    due: string
    noDueDate: string
    overdue: string
  }
  page: ReviewPageContent
}

/** A dialog with an optional or required comment. */
export interface ReviewCommentDialog {
  title: string
  description: string
  label: string
  confirm: string
}

export interface ReviewPageContent {
  fileFailed: string
  /** `{title}` is replaced. */
  pageTitle: string
  back: LinkContent
  /** `{name}` / `{names}` are replaced. */
  author: string
  coAuthors: string
  /** `{date}` is replaced. */
  due: string
  overdue: string
  file: {
    title: string
    download: string
    /** `{title}` is replaced. */
    viewerTitle: string
    /** The same, for a Word file's preview. */
    docxViewerTitle: string
    fallback: { text: string; openPdf: string; newTabHint: string }
  }
  compliance: {
    title: string
    none: string
    running: string
    /** Accessible name of the score; `{score}` is replaced. */
    score: string
    viewReport: string
  }
  actions: {
    title: string
    completeReview: string
    returnToAuthor: string
    route: string
    approve: string
    publish: string
  }
  /** When there's nothing for the user to do now. `{date}`, `{names}` are replaced. */
  status: {
    reviewCompleted: string
    historical: string
    approved: string
    waitingFor: string
    waitingForReviews: string
    returned: string
    published: string
  }
  dialogs: {
    cancel: string
    /** `{count}` and `{max}` are replaced. */
    counter: string
    complete: ReviewCommentDialog
    approve: ReviewCommentDialog
    return: ReviewCommentDialog & { required: string }
    route: {
      title: string
      description: string
      pickerLabel: string
      /** `{department}` is replaced with the SOP's department. */
      pickerHint: string
      required: string
      noneEligible: string
      noteLabel: string
      confirm: string
    }
    /** `{title}` and `{department}` are replaced. */
    publish: { title: string; description: string; confirm: string }
  }
  /** Shown after each action. `{name}` and `{department}` are replaced. */
  messages: {
    completed: string
    returned: string
    routed: string
    approved: string
    published: string
  }
}

/* ---------- Admin portal ---------- */

export interface AdminShellContent extends SidebarContent {
  skipLink: string
  openMenu: string
  drawerLabel: string
  /** The admin's name and avatar in the top bar; `{name}` is replaced in the label. */
  profileLink: LinkContent
  /** Accessible text of the pending requests count in the sidebar; `{count}` is replaced. */
  pendingLabel: string
}

export interface AdminContent {
  shell: AdminShellContent
  /** Browser tab title of every admin page; `{page}` is replaced. */
  pageTitle: string
  usersList: AdminUsersListContent
  /** One line about each permission (Add User, Edit User). */
  permissionDescriptions: Record<Permission, string>
  addUser: AdminAddUserContent
  editUser: AdminEditUserContent
  userDetails: AdminUserDetailsContent
  deleteUser: AdminDeleteUserContent
  reactivateUser: AdminReactivateUserContent
  departmentsList: AdminDepartmentsListContent
  departmentForm: AdminDepartmentFormContent
  departmentDetails: AdminDepartmentDetailsContent
  requestsList: AdminRequestsListContent
  requestDetails: AdminRequestDetailsContent
  regulations: AdminRegulationsContent
  regulationForm: AdminRegulationFormContent
  regulationDetails: AdminRegulationDetailsContent
}

/** Labels shared by the regulations pages for a GVP version's details. */
/** The details of a GVP version, in this order. */
export interface GuidelineVersionFields {
  title: string
  version: string
  issued: string
  added: string
  addedBy: string
  source: string
  file: string
  requirements: string
}

export interface AdminRegulationsContent {
  title: string
  subtitle: string
  addVersion: LinkContent
  /** Add New Version while another version is processing; `{version}` is replaced. */
  inProgress: { title: string; text: string; view: string; close: string }
  /** "GVP version {version}" */
  versionName: string
  /** Shown after adding a version; `{version}` is replaced. */
  added: string
  current: {
    title: string
    badge: string
    /** No version is current yet (a new organization): what to do, or that the first one is being processed. */
    empty: { text: string; action: string; processing: string }
  }
  /** An added version's processing status, shown next to its version number in the list. */
  processingStatus: { waiting: string; processing: string; ready: string; failed: string }
  fields: GuidelineVersionFields
  /** An empty value. */
  none: string
  /** "Added By" for a version with no recorded uploader (a temporary placeholder; see admin.en.ts). */
  addedByFallback: string
  /** Read by screen readers after the Source link. */
  newTab: string
  requirementsCount: CountText
  /** The versions admins added couldn't be loaded (the published ones are still listed). */
  addedLoadFailed: { text: string; retry: string }
  /** Every version, newest first; `preview`, `edit` and `delete` head the action columns. */
  history: {
    title: string
    tableLabel: string
    columns: { title: string; version: string; issued: string; added: string; preview: string; edit: string; delete: string }
    /** No version at all yet (a new organization). */
    empty: string
  }
  /** `{title}` and `{version}` are replaced; the result is `{name}` below. */
  versionLabel: string
  /** Accessible names and tooltips of each row's icon buttons. */
  actions: { view: string; edit: string; delete: string }
  /** Why Delete is disabled (its tooltip, and read after its name), and why the database refused it (in the dialog): the current version, or one a compliance check used. */
  deleteBlocked: { current: string; used: string }
  updated: string
  deleted: string
  /** After deleting a version that was being processed: its processing stops, then it is deleted. */
  cancelled: string
  /**
   * `description`: the question for a version that is not being processed; `waiting` and `processing` instead, for an
   * added version waiting to be processed or being processed (deleting it cancels or stops that). `{name}` is the
   * version's label (`versionLabel`). `permission` and `failed`: why deleting didn't work, shown in the dialog.
   */
  deleteDialog: {
    title: string; description: string; waiting: string; processing: string; cancel: string; confirm: string; permission: string; failed: string
  }
}

export interface AdminRegulationFormContent {
  title: string
  /** Editing a version: its heading (no subtitle) and button. */
  editTitle: string
  save: string
  subtitle: string
  back: LinkContent
  /** The Title field (`title` is the page's heading). */
  titleField: { label: string }
  version: { label: string; hint: string }
  issuedDate: { label: string }
  /** Read-only: today in Asia/Riyadh. */
  addedDate: { label: string }
  file: FileDropzoneText
  /** Editing a published version with no PDF: the File field's hint (the PDF is optional there). */
  attachHint: string
  source: { label: string; placeholder: string }
  submit: string
  cancel: string
  errors: {
    titleRequired: string
    titleTooLong: string
    versionInvalid: string
    /** `{version}` is replaced. */
    versionExists: string
    /** `{current}` is replaced with the current version. */
    versionNotHigher: string
    /** Another version is still being processed; `{version}` is replaced. */
    versionProcessing: string
    addedRequired: string
    issuedRequired: string
    issuedAfterAdded: string
    fileRequired: string
    fileNotPdf: string
    sourceRequired: string
    sourceInvalid: string
    /** Not a link from sfda.gov.sa. */
    sourceNotSfda: string
    sourceTooLong: string
    fileExists: string
    /** The PDF is over the limit (refused before uploading, or by the database); `{max}` is replaced, e.g. "20 MB". */
    fileTooLarge: string
    uploadFailed: string
    /** Saving was refused: not an admin (any more). */
    permission: string
    /** Anything else, e.g. no connection. */
    failed: string
  }
  /** `{version}` is replaced. */
  dialog: { title: string; description: string; confirm: string; cancel: string }
}

export interface AdminRegulationDetailsContent {
  back: LinkContent
  details: { title: string }
  /** The File card: `{fileName}` is replaced; `unavailable` when the version has no PDF, `openFailed` when its link couldn't be made. */
  file: {
    title: string
    unavailable: string
    openFailed: string
    viewerTitle: string
    fallback: { text: string; openPdf: string; newTabHint: string }
  }
  requirements: {
    title: string
    tableLabel: string
    /** While a published version's passages are read on its page; `failed` and `retry` when they couldn't be. */
    loading: string
    failed: string
    retry: string
    columns: { id: string; module: string; section: string; title: string; page: string; summary: string }
    /** `{page}` is replaced. */
    page: string
  }
  /** The processing card of an added version (GVP phase 2). */
  processing: {
    title: string
    status: { waiting: string; processing: string; ready: string; failed: string }
    /** Shown while the version is waiting or being processed. */
    keepWorking: string
    /**
     * A waiting version's place in the queue of the one compliance service, which serves every organization:
     * `next` when it is processed next, `position` otherwise (`{position}` is replaced).
     */
    queue: { next: string; position: string }
    /**
     * `{stage}`, `{detail}` and `{percent}` are replaced (the stage and detail come from the compliance
     * service, e.g. "Preparing requirements" and "batch 32 of 186"); `withoutDetail` when there is no
     * detail; `starting` is the stage before the service reported one; `label` names the progress bar.
     */
    progress: { withDetail: string; withoutDetail: string; starting: string; label: string }
    /** `{requirements}` and `{sections}` are replaced. */
    report: string
    /** `{pages}` is replaced. */
    pages: string
    warningsTitle: string
    /** `{sections}`: the excluded section codes this version doesn't have. */
    missingExcluded: string
    retry: string
    makeCurrent: string
    /** `{version}` is replaced. */
    confirm: string
    confirmAction: string
    cancel: string
    madeCurrent: string
    failedAction: string
  }
}

export interface AdminRequestDetailsContent {
  /** Browser tab title; `{title}` is replaced with the request's title. */
  pageTitle: string
  back: LinkContent
  requester: { title: string; name: string; email: string; homeDepartment: string; userPage: string }
  request: {
    title: string
    type: string
    requestTitle: string
    description: string
    department: string
    submitted: string
    status: string
  }
  /** `{admin}` and `{date}` are replaced. */
  decided: { approved: string; rejected: string }
  respond: { title: string; approve: string; reject: string }
  /** Why Approve or Reject can't be used. `{name}` and `{department}` are replaced. */
  reasons: {
    approved: string
    rejected: string
    cancelled: string
    departmentRemoved: string
    requesterDeleted: string
  }
  /** `guideline`: a Regulatory Guideline Addition (approving adds no guideline). */
  approveDialog: { title: string; access: string; change: string; guideline: string; confirm: string; cancel: string }
  /** `description` names the requester; `deletedDescription` is used when their account was deleted. */
  rejectDialog: { title: string; description: string; deletedDescription: string; confirm: string; cancel: string }
  approvedNotice: string
  rejectedNotice: string
  /** For permission and role change requests: points to the user page link in the Requester section. */
  changeHint: string
  /** For Regulatory Guideline Addition: approving records the decision only; the link to add the guideline. */
  guidelineHint: { text: string; link: string }
  /** A saved request's response couldn't be saved (for example, it was cancelled or decided meanwhile). */
  decideFailed: string
}

export type AdminRequestTabKey = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'all'

export interface AdminRequestsListContent {
  title: string
  subtitle: string
  tabsLabel: string
  tabs: Record<AdminRequestTabKey, string>
  search: { label: string; placeholder: string }
  count: CountText
  /** Accessible name of the table. */
  tableLabel: string
  columns: { requester: string; title: string; type: string; department: string; submitted: string; status: string }
  /** Shown instead of a department for requests that aren't about one. */
  noDepartment: string
  /** Visually hidden "Department requested:" before the department on phones. */
  departmentLabel: string
  empty: Record<AdminRequestTabKey, string>
  /** When a search finds nothing in the tab. */
  noMatches: string
  /** The saved requests couldn't be read (the others are still listed). */
  loadFailed: { text: string; retry: string }
}

export interface AdminDepartmentFormContent {
  add: { title: string; subtitle: string; submit: string }
  /** `{name}` is replaced with the department's current name. */
  edit: { title: string; subtitle: string; submit: string }
  /** Back to the list (Add) or to the department (Edit; `{name}` is replaced). */
  backToList: LinkContent
  backToDepartment: string
  name: { label: string }
  /** `hint`: the Add/Edit Department page only. `counter`: the dialog; `{count}` and `{max}` are replaced. */
  description: { label: string; hint: string; counter: string }
  /** Optional. */
  email: { label: string; placeholder: string }
  cancel: string
  /** The primary button of the Add and Edit Department dialogs on Divisions and Departments. */
  dialogSubmit: { add: string; edit: string }
  errors: {
    nameRequired: string
    nameTooLong: string
    descriptionTooLong: string
    emailInvalid: string
  }
}

export interface AdminDepartmentDetailsContent {
  back: LinkContent
  added: string
  updated: string
  /** A section title with its count, e.g. "Users (5)"; `{title}` and `{count}` are replaced. */
  titleWithCount: string
  details: { title: string; description: string; noDescription: string }
  users: { title: string; empty: string }
  edit: string
}

export interface AdminDepartmentsListContent {
  title: string
  subtitle: string
  addDepartment: LinkContent
  search: { label: string; placeholder: string }
  count: CountText
  /** Accessible name of the table. */
  tableLabel: string
  columns: { name: string; description: string; members: string; withAccess: string; sops: string }
  /** Card labels on phones: `{count}` is replaced. */
  cardCounts: { members: CountText; withAccess: CountText; sops: CountText }
  empty: string
}

export interface AdminAddUserContent {
  title: string
  subtitle: string
  back: LinkContent
  name: { label: string }
  email: { label: string }
  phone: { label: string; hint: string }
  /** Searchable list of divisions. */
  division: { label: string; placeholder: string; toggle: string; noMatches: string }
  /**
   * Searchable list of the chosen division's departments. `divisionHasNone`: shown in the list, in place of options,
   * when the chosen division has no departments yet.
   */
  department: { label: string; placeholder: string; selectDivisionFirst: string; toggle: string; noMatches: string; divisionHasNone: string }
  position: { label: string }
  permissions: { legend: string }
  submit: string
  /** The submit button while adding. */
  adding: string
  cancel: string
  /** Above the reason when the server refused. */
  notAdded: string
  /**
   * `admin-managed-separately`: the email is a deactivated Admin's; `deactivated-staff`: a deactivated staff
   * member's (reactivated from the Deactivated Staff tab only); `invitation-failed`: a staff member's whose
   * invitation was cancelled, and whose new invitation couldn't be sent.
   */
  failures: Record<'forbidden' | 'email-taken' | 'invalid' | 'admin-exclusive' | 'approver-quality' | 'department-unavailable' | 'account-failed' | 'account-blocked' | 'admin-managed-separately' | 'deactivated-staff' | 'invitation-failed' | 'failed', string>
  errors: {
    nameRequired: string
    emailInvalid: string
    emailTaken: string
    /** Add Admin and Edit Admin only: the email is a staff member's whose invitation was cancelled. Else emailTaken. */
    emailCancelledStaff?: string
    phoneRequired: string
    phoneInvalid: string
    divisionRequired: string
    departmentRequired: string
    positionRequired: string
    /** `{max}` is replaced. */
    positionTooLong: string
    approverOutsideQuality: string
  }
}

/** Edit User: its fields, Cancel and the back link are Add User's. */
export interface AdminEditUserContent {
  title: string
  /** One line under the staff member's name. */
  subtitle: string
  submit: string
  /** The submit button while saving. */
  saving: string
  /** Shown after saving, when everything changed is in the database. */
  saved: string
  /** Above the reasons when the permission rules refuse saving. */
  refused: string
  /** Above the reason when the database couldn't save. */
  notSaved: string
  failures: Record<'forbidden' | 'not-found' | 'conflict' | 'invalid' | 'self-admin' | 'last-admin' | 'admin-exclusive' | 'approver-quality' | 'department-unavailable' | 'department-required' | 'failed', string>
  /** A permission still in use, with the number of SOPs; `{permission}` and `{count}` are replaced. */
  inUse: { one: string; other: string }
  /** The other changes were saved, but the email wasn't: above the reason. */
  emailNotSaved: string
  emailFailures: Record<'forbidden' | 'not-found' | 'email-taken' | 'invalid' | 'account-failed' | 'failed', string>
  /** A department change refused while SOP work is in progress; `{count}` is the number of SOPs. */
  transfer: { title: string; message: string; count: CountText }
  /** Asked before leaving the form with unsaved changes. */
  discard: { title: string; description: string; keep: string; discard: string }
}

export interface AdminUserDetailsContent {
  back: LinkContent
  /** Opens Edit Staff. */
  edit: string
  /** The labelled Delete button in the header; it deactivates the staff member. */
  delete: string
  /** Delete's label while the deactivation is being saved. */
  deleting: string
  /** The email's copy button; `{name}` is replaced. */
  copyEmail: string
  copied: string
  copyFailed: string
  /** Shown after adding a user. */
  added: string
  /** Shown after adding a user whose invitation email couldn't be sent. */
  addedInvitationFailed: string
  /** Shown after Add Staff reactivated a deactivated staff member and sent a new invitation. */
  reactivated: string
  /** Shown after a reactivation whose invitation couldn't be sent (and that couldn't be undone). */
  reactivatedInvitationFailed: string
  /** The rows, in this order; `notSet` for an empty value. */
  details: {
    title: string
    name: string
    email: string
    phone: string
    division: string
    department: string
    position: string
    permission: string
    notSet: string
  }
  /**
   * Why a change is refused. `{name}` (the user) and `{sops}` (SOP codes; with their
   * status for reviewers and approvers) are replaced.
   */
  blockers: {
    selfDelete: string
    selfAdmin: string
    lastAdmin: string
    inUse: Record<'author' | 'reviewer' | 'approver', string>
    /** A permission that can't be removed; `{permission}` and `{reason}` are replaced. */
    cantRemove: string
    /** An SOP with its status, e.g. "Data Integrity (Returned)"; `{title}` and `{status}` are replaced. */
    sopWithStatus: string
  }
}

/** One or several, e.g. "1 user" / "9 users"; `{count}` is replaced. */
export interface CountText {
  one: string
  other: string
}

/** The Filter control (FilterPopover) on every list page that filters by division and department. */
export interface FiltersContent {
  /** The field's visible label and accessible name. */
  label: string
  /** The field's text while nothing is chosen. */
  all: string
  /** The panel's heading. */
  title: string
  clearAll: string
  /** `count`: in the field's summary, e.g. "2 divisions" (`{count}` is replaced). */
  division: { legend: string; empty: string; count: CountText }
  department: { legend: string; empty: string; count: CountText }
  /** Staff only: the permissions (their chip labels are usersEn.permissions, as on the badges). */
  /** `others`: staff with none of Author, Reviewer and Approver. */
  permission: { legend: string; count: CountText; others: string }
}

export interface AdminUsersListContent {
  title: string
  /** One line under the page heading. */
  subtitle: string
  addUser: LinkContent
  search: { label: string; placeholder: string }
  /**
   * The Sort dropdown: its label, one option per order (the first is the default, marked "(default)") and the headings
   * of its groups. `invitationsDefault`: the default's name on Sent Invitations, where it is the newest sent first.
   */
  sort: { label: string; options: Record<StaffSort, string>; invitationsDefault: string; groups: Record<StaffSortGroup, string> }
  /** Clears the search, the Filter and the sort. */
  clearFilters: string
  /** The tabs above the table: active staff (the default), deactivated staff and sent invitations. `label` names the tab list. */
  tabs: { label: string; active: string; deactivated: string; invitations: string }
  /** Accessible name of the table. */
  tableLabel: string
  /**
   * `preview`, `edit`, `delete` and `reactivate`: the action columns' headings, as on Divisions and Departments
   * (Active Staff has Delete, Deactive Staff has Reactivate in that column).
   */
  columns: { name: string; division: string; department: string; permissions: string; preview: string; edit: string; delete: string; reactivate: string }
  /** An empty cell (e.g. no division). */
  none: string
  /** Accessible names and tooltips of the row's icon buttons; `{name}` is replaced. */
  actions: { view: string; edit: string }
  /** No active staff (match the search and Filter). */
  empty: string
  /** No deactivated staff (match the search and Filter). */
  emptyDeactivated: string
  /** The Sent Invitations tab. */
  invitations: AdminStaffInvitationsContent
}

/**
 * Staff → Sent Invitations: staff who were invited and haven't activated their account. `{name}` and
 * `{email}` are replaced where they appear.
 */
export interface AdminStaffInvitationsContent {
  /** Above the table. */
  note: string
  /** Accessible name of the table. */
  tableLabel: string
  columns: { name: string; email: string; status: string; sentDate: string; actions: string }
  statuses: { sent: string; expired: string }
  /** The Filter on this tab: its one section, and the field's text while nothing is chosen. */
  filter: { legend: string; all: string; count: CountText }
  copyEmail: string
  copied: string
  copyFailed: string
  /** Accessible names and tooltips of the row's icon buttons. */
  actions: { preview: string; resend: string; resending: string; resendUnavailable: string; cancel: string; cancelling: string }
  /** No invitations (match the search and Filter). */
  empty: string
  /** The invitations couldn't be read. */
  loadFailed: string
  /** The Preview pop-up: the same details as the Add Staff form. */
  preview: {
    name: string; email: string; phone: string; division: string; department: string; position: string; permission: string
    notSet: string; close: string
  }
  /** Cancel Invitation's confirmation, and what it says afterwards. */
  cancel: {
    title: string
    description: string
    consequences: string[]
    keep: string
    confirm: string
    done: string
    refused: string
    failures: Record<CancelInvitationFailure, string>
  }
  /** Above the reason when a resend didn't send. */
  resendRefused: string
}

/**
 * Admins → Sent Invitations: Admins who were invited and haven't activated their account. As on Staff, but the
 * Preview shows what Add Admin asks for (no division, department or position).
 */
export type AdminInvitationsContent = Omit<AdminStaffInvitationsContent, 'preview'> & {
  preview: { name: string; email: string; phone: string; permission: string; notSet: string; close: string }
}

/**
 * Delete on Staff (the Active Staff tab, a staff member's page and Edit Staff): deactivates the staff member
 * (nothing is removed). `{name}` is replaced.
 */
export interface AdminDeleteUserContent {
  button: string
  /** The button's label while the deactivation is being saved; `{name}` is replaced. */
  busy: string
  title: string
  description: string
  /** What deleting does, listed under the description. */
  consequences: string[]
  cancel: string
  confirm: string
  refused: string
  done: string
  /** Why the server refused; `responsibilities-in-progress` uses `inProgress`. */
  failures: Record<'forbidden' | 'not-found' | 'self-delete' | 'admin-managed-separately' | 'failed', string>
  /** SOP work in progress; `{name}` and `{count}` are replaced. */
  inProgress: { one: string; other: string }
}

/**
 * Reactivate on Staff (the Deactive Staff tab, a deactivated staff member's page and Edit Staff): makes them
 * active again. `{name}` is replaced.
 */
export interface AdminReactivateUserContent {
  /** Accessible name and tooltip of the icon button. */
  button: string
  /** The labelled button on a staff member's page and Edit Staff. */
  label: string
  /** While it is being saved. */
  busy: string
  title: string
  description: string
  cancel: string
  confirm: string
  refused: string
  done: string
  failures: Record<ReactivateStaffFailure, string>
}

/** The public Request Hawkim form (pages/RequestHawkimPage.tsx). */
export interface RequestHawkimContent {
  pageTitle: string
  logoAlt: string
  title: string
  text: string
  fields: {
    organization: string
    contactName: string
    /** The contact person's email. */
    email: string
    phone: string
    phoneHint: string
    organizationEmail: string
    organizationEmailPlaceholder: string
    /** The five fields shown when the National address is chosen (the choice's text is in `location`). */
    organizationBuildingNumber: string
    organizationStreetName: string
    organizationDistrict: string
    organizationCity: string
    organizationPostalCode: string
    /** Under Building number and Postal code: how many digits. */
    buildingNumberHint: string
    postalCodeHint: string
    /** The one field shown when the Google Maps link is chosen. */
    organizationMapsUrl: string
    organizationMapsUrlPlaceholder: string
    /** Under the Google Maps link and the Website. */
    linkHint: string
    /** Labelled "(Optional)", like Message. */
    organizationWebsite: string
    organizationWebsitePlaceholder: string
    organizationDescription: string
    organizationDescriptionPlaceholder: string
    /** `{count}` and `{max}` are replaced. */
    organizationDescriptionCounter: string
    approxUsers: string
    /** Labelled "(Optional)", like the optional fields of the other forms. */
    message: string
    messagePlaceholder: string
    /** `{count}` and `{max}` are replaced. */
    messageCounter: string
  }
  /** The form's two bordered groups' titles. */
  groups: { organization: string; contact: string }
  /** The location choice: the National address or a Google Maps link (one only; the chosen one is required). */
  location: OrganizationLocationContent
  submit: string
  backLink: LinkContent
  errors: {
    required: string
    /** "Required" for the Contact person group's fields (labelled only Name, Email and Phone). */
    contactRequired: { contactName: string; email: string; phone: string }
    email: string
    phone: string
    approxUsers: string
    /** A website that isn't an https:// link. */
    url: string
    /** A Google Maps link that isn't one (lib/organizationDetails.ts GOOGLE_MAPS_PATTERN). */
    mapsUrl: string
    /** A Google Maps link or website that only lacks https:// (none, or http://). */
    httpsRequired: string
    /** A building number that isn't 4 digits (Arabic-Indic digits count). */
    buildingNumber: string
    /** A postal code that isn't 5 digits (Arabic-Indic digits count). */
    postalCode: string
    tooLong: string
    /** On the Organization field after Send Request: an earlier request (whatever its status) has this name. */
    organizationTaken: string
    /** On the Email field after Send Request: an earlier request (whatever its status) has this email. */
    emailTaken: string
    /** On the Email field after Send Request: an account (any organization, deactivated included) has this email. */
    emailRegistered: string
    /** On the Organization email field: it is the same as the contact person's email (ignoring case and spaces). */
    sameEmail: string
    notConnected: string
    failed: string
  }
  /** `{name}` and `{email}` are the contact person and the address entered. */
  sent: { title: string; text: string; action: LinkContent }
}

/** The Hawkim team's review page for a request (pages/ReviewRequestPage.tsx). */
export interface ReviewRequestContent {
  pageTitle: string
  logoAlt: string
  loading: string
  title: string
  text: string
  /**
   * `jobTitle` (Position): only for requests sent before it was removed from the form. `email`: the contact person's.
   * `organizationAddress` (Previous address): only for requests sent before the National address, which have one.
   */
  labels: {
    organization: string; contactName: string; jobTitle: string; email: string; phone: string
    organizationEmail: string; organizationAddress: string; organizationMapsUrl: string; organizationWebsite: string; organizationDescription: string
    organizationBuildingNumber: string; organizationStreetName: string; organizationDistrict: string; organizationCity: string
    organizationPostalCode: string
    approxUsers: string; message: string; received: string
  }
  /** An organization detail the request doesn't have (sent before the form asked, or an optional one left empty). */
  notProvided: string
  noMessage: string
  accountExists: string
  accept: string
  reject: string
  /** Shown when the link is wrong, expired or already used. */
  notFound: { title: string; text: string }
  expired: { title: string; text: string }
  decided: { accepted: { title: string; text: string }; rejected: { title: string; text: string } }
  /** Someone else decided while this page was open. */
  alreadyDecided: { title: string; text: string }
  /** After the team's decision. `{email}` is the requester's address. */
  accepted: { title: string; text: string; emailFailed: string }
  rejected: { title: string; text: string }
  errors: { emailInUse: string; organizationTaken: string; accountFailed: string; notConnected: string; failed: string }
}

/** The page controls under a long list. `{page}` is the page number. */
export interface PaginationContent {
  /** The accessible name of the controls (a nav landmark). */
  label: string
  previous: string
  next: string
  /** Accessible names of Previous and Next (they show only an arrow on small screens). */
  previousPage: string
  nextPage: string
  page: string
}

/** DEVELOPMENT ONLY: the sample SOPs for trying pagination. `{n}` is the sample number. */
export interface DevSamplesContent {
  title: string
}

/* ---------- Admin portal: Manage Organization → Admins ---------- */

/** What the Add/Edit form says about the fields every account has (Staff's form shows more). */
export interface UserFormText {
  back: LinkContent
  name: { label: string }
  email: { label: string }
  phone: { label: string; hint: string }
  cancel: string
  errors: Pick<AdminAddUserContent['errors'], 'nameRequired' | 'emailInvalid' | 'emailTaken' | 'emailCancelledStaff' | 'phoneRequired' | 'phoneInvalid'>
}

/** The two administrator levels, as shown. */
export type AdminRoleKey = 'superAdmin' | 'admin'

/** Why an Admins action was refused by the server. */
export type AdminActionFailure =
  | 'forbidden' | 'not-found' | 'invalid' | 'super-admin-required' | 'super-admin-protected'
  | 'recipient-not-admin' | 'recipient-self' | 'failed'

/** Why Reactivate Admin was refused by the server. Nothing changed. */
export type ReactivateAdminFailure =
  | 'forbidden' | 'not-found' | 'super-admin-required' | 'email-taken' | 'account-unavailable' | 'failed'

export interface AdminsContent {
  /** Browser tab title; `{page}` is replaced. */
  pageTitle: string
  roles: Record<AdminRoleKey, string>
  /** What the Super Admin is: the tooltip of the Super Admin badge in the Admins table. */
  superAdminTooltip: string
  list: {
    title: string
    description: string
    add: LinkContent
    search: { label: string; placeholder: string }
    /** The Filter's Role section. */
    role: { legend: string; count: CountText }
    /**
     * The orders, each listed under its group: Date added (the default, oldest first, and newest first) or Name.
     * `invitationsDefault`: the default on Sent Invitations (the newest sent first).
     */
    sort: { label: string; options: Record<AdminSort, string>; groups: Record<AdminSortGroup, string>; invitationsDefault: string }
    clearFilters: string
    tableLabel: string
    /** The Active Admins / Deactivated Admins / Sent Invitations tabs (`?status=deactivated`, `?status=invitations`), as on the Staff page. */
    tabs: { label: string; active: string; deactivated: string; invitations: string }
    /** `preview`, `edit`, `delete`: the action columns' headings; `reactivate` replaces `delete` on Deactivated Admins. */
    columns: { name: string; email: string; phone: string; role: string; preview: string; edit: string; delete: string; reactivate: string }
    none: string
    /** `{name}` is replaced. */
    actions: { view: string; edit: string }
    empty: string
    /** The Deactivated Admins tab has no one. */
    emptyDeactivated: string
    noMatches: string
    loading: string
    /** The administrators or the Super Admin couldn't be loaded. */
    loadFailed: string
    retry: string
    /** The Sent Invitations tab. */
    invitations: AdminInvitationsContent
  }
  add: {
    title: string
    subtitle: string
    submit: string
    adding: string
    notAdded: string
    /**
     * `deactivated-admin`: the email is a deleted Admin's (reactivated from the Deactivated Admins tab instead);
     * `deactivated-staff`: a deactivated staff member's (reactivated from the Deactivated Staff tab instead);
     * `super-admin-required`: only the Super Admin adds Admins (the viewer isn't the Super Admin, or no longer is).
     */
    failures: Record<'forbidden' | 'email-taken' | 'invalid' | 'account-failed' | 'account-blocked' | 'deactivated-admin' | 'deactivated-staff' | 'super-admin-required' | 'failed', string>
    /** Only the Super Admin adds Admins: the notice on the Admins list when anyone else opens Add Admin. */
    readOnly: string
  }
  form: UserFormText
  edit: {
    title: string
    subtitle: string
    submit: string
    saving: string
    saved: string
    notSaved: string
    failures: Record<AdminActionFailure, string>
    /**
     * Only the Super Admin edits Admins: the notice on the Admin's page when anyone else opens Edit Admin (their own
     * included), and the explanation when the Super Admin couldn't be read.
     */
    readOnly: string
    discard: { title: string; description: string; keep: string; discard: string }
  }
  details: {
    back: LinkContent
    title: string
    name: string
    email: string
    phone: string
    role: string
    notSet: string
    edit: string
    /** The copy icon beside the email: accessible name and tooltip (`{name}` is replaced), then its confirmations. */
    copyEmail: string
    copied: string
    copyFailed: string
    /** Shown to a regular Admin on the Super Admin's page. */
    superAdminReadOnly: string
    /** Shown to the Super Admin on their own page. */
    ownSuperAdmin: string
    added: string
    addedInvitationFailed: string
  }
  delete: {
    /** Accessible name of the Trash button; `{name}` is replaced. */
    button: string
    /** Visible label of the Delete button on an Admin's page. */
    label: string
    /** `{name}` is replaced. */
    title: string
    description: string
    cancel: string
    confirm: string
    deleting: string
    /** `{name}` is replaced. */
    done: string
    /** Above the reason when deleting is refused; `{name}` is replaced. */
    notDeleted: string
  }
  /**
   * Reactivate Admin (Super Admin only), on the Deactivated Admins tab and a deleted Admin's page, the same layout as
   * Reactivate Staff. `{name}` is replaced in `button`, `busy`, `title`, `refused` and `done`.
   */
  reactivate: {
    /** Accessible name and tooltip of the icon-only button. */
    button: string
    /** Visible label of the button on a deleted Admin's page. */
    label: string
    busy: string
    title: string
    description: string
    cancel: string
    confirm: string
    /** Above the reason when reactivating is refused. */
    refused: string
    done: string
    failures: Record<ReactivateAdminFailure, string>
  }
  transfer: {
    button: string
    title: string
    /** `{name}` is replaced in each. */
    intro: string
    /** Before the list of consequences. */
    proceed: string
    consequences: string[]
    effect: string
    cancel: string
    confirm: string
    transferring: string
    /** `{name}` is replaced. */
    done: string
    notTransferred: string
  }
  failures: Record<AdminActionFailure, string>
}

/* ---------- Organizational Structure (every signed-in user; "Staff" wording on this page only) ---------- */

export interface OrganizationContent {
  /** The browser tab's title, from the heading, e.g. "Sitco Structure | Hawkim". */
  pageTitle: (heading: string) => string
  /** The heading without an organization name (missing, empty, or still loading). */
  title: string
  /** The heading with the organization's name, e.g. "Sitco Structure". */
  titleFor: (organization: string) => string
  /** The short description under the heading. */
  subtitle: string
  retry: string
  loading: string
  error: string
  /** No divisions or departments at all. */
  empty: string
  /** Nothing matches the search and filters. */
  noMatches: string
  name: string
  email: string
  /** Read by screen readers instead of the "—" shown when there is no email. */
  noEmail: string
  /** "Departments (n)" under a division's name. */
  departmentCount: (count: number) => string
  /** "Staff (n)" under a department's name. */
  staffCount: (count: number) => string
  noStaff: string
  /** A department's staff list (its table, and its scroll area when it scrolls), e.g. "Staff of Quality". */
  staffListLabel: (department: string) => string
  noDepartments: string
  /** Screen-reader prefix of a person's permissions. */
  rolesLabel: string
  /** The copy button's accessible name, e.g. "Copy email for Dana Fahad". */
  copyEmail: (name: string) => string
  copied: string
  copyFailed: string
  search: string
  searchPlaceholder: string
  /** The Filter control's Permission section (the other texts are filtersEn's); `roleCount` is its summary. */
  roleFilter: string
  roleCount: CountText
  sort: string
  sortOptions: Record<OrganizationSort, string>
  /** Headings of the Sort menu's groups. */
  sortGroups: Record<OrganizationSortGroup, string>
  /**
   * A staff member's Profile Preview, opened from their name: what this page already shows about them
   * (no phone or other private details). `open` names the name's button; `notSet` is an empty value.
   */
  profilePreview: {
    open: (name: string) => string
    close: string
    email: string
    /** The phone number from their profile (as stored, +9665XXXXXXXX), as on My Profile. */
    phone: string
    position: string
    division: string
    department: string
    permission: string
    notSet: string
  }
  /**
   * A department's read-only details pop-up, opened from its name (the same fields as the admin preview:
   * division, description, email). `open` names the name's button; `toggle` names the arrow that shows or
   * hides its staff; `notSet` is an empty value.
   */
  divisionPreview: {
    open: (name: string) => string
    toggle: (name: string) => string
  }
  departmentPreview: {
    open: (name: string) => string
    toggle: (name: string) => string
  }
}

/** The five values of the National address (20261230120000), in the order shown. */
export type NationalAddressField = 'buildingNumber' | 'streetName' | 'district' | 'city' | 'postalCode'

/** How an organization gives its location (20261230120000): its National address or a Google Maps link. */
export type OrganizationLocation = 'national' | 'maps'

/** The radio buttons choosing the location (Request Hawkim, Edit Organization). */
export interface OrganizationLocationContent {
  legend: string
  /** Each radio button's label. */
  options: Record<OrganizationLocation, string>
  /** Read out by screen readers after the choice changes: which fields are shown now. */
  shown: Record<OrganizationLocation, string>
}

/** A field of the Organization Profile, in the order shown. */
export type OrganizationProfileField = 'name' | 'email' | 'description' | NationalAddressField | 'mapsUrl' | 'website'

/**
 * Organization Profile in the admin portal (pages/admin/OrganizationProfilePage.tsx): every active Admin sees the
 * organization's details; the Super Admin edits them.
 */
export interface OrganizationProfileContent {
  pageTitle: string
  title: string
  subtitle: string
  /** The card's heading. */
  detailsTitle: string
  /** The box holding the National address's five values. */
  nationalAddressTitle: string
  /** The location choice in the form: the National Address or a Google Maps link. */
  location: OrganizationLocationContent
  /**
   * The single-text address saved before the National address: shown read-only until the National address is
   * saved. `note` is shown with it in the form, when the National Address is chosen.
   */
  previousAddress: { label: string; note: string }
  /** `formLabel`: the label in the form when it differs, e.g. "(Optional)". */
  fields: Record<OrganizationProfileField, { label: string; formLabel?: string; placeholder?: string; hint?: string }>
  /** A value not saved yet. */
  notSet: string
  /** Opens a link (the Google Maps link, the website) in a new tab; `{label}` is replaced. */
  opensInNewTab: string
  edit: string
  save: string
  saving: string
  cancel: string
  /** Shown to Admins who aren't the Super Admin. */
  readOnly: string
  loading: string
  loadFailed: string
  retry: string
  saved: string
  /** Above the reasons when saving is refused; what was typed stays. */
  notSaved: string
  errors: {
    required: Record<'name' | 'email' | 'description' | NationalAddressField | 'mapsUrl', string>
    /** A building number that isn't 4 digits / a postal code that isn't 5 digits (Arabic-Indic digits count). */
    buildingNumberInvalid: string
    postalCodeInvalid: string
    emailInvalid: string
    urlInvalid: string
    /** A Google Maps link that isn't one (lib/organizationDetails.ts GOOGLE_MAPS_PATTERN). */
    mapsUrlInvalid: string
    tooLong: string
  }
  failures: { forbidden: string; invalid: string; failed: string }
  copyEmail: string
  copied: string
  copyFailed: string
  discard: { title: string; description: string; keep: string; discard: string }
}

/** The copy button next to a displayed email address, where the page has no copy texts of its own. */
export interface EmailCopyContent {
  /** Accessible name and tooltip; `{name}` is the person's name. */
  copyNamed: string
  /** On My Profile (the signed-in person's own email). */
  copyOwn: string
  copied: string
  failed: string
}
