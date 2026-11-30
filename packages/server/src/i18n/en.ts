/** English, the default language and the reference every other dictionary translates. Messages are ICU. */
export const en = {
  common: {
    skipToContent: "Skip to content",
    signOut: "Sign out",
    email: "Email",
    password: "Password",
    name: "Name",
    problems: "Check the fields below.",
  },
  password: {
    tooShort: "Use at least {min, plural, one {# character} other {# characters}}.",
    tooLong: "Use at most {max, plural, one {# character} other {# characters}}.",
    hint: "At least {min, plural, one {# character} other {# characters}}. A few unrelated words are easy to remember and hard to guess.",
  },
  field: {
    required: "Fill in this field.",
    tooLong: "This is too long.",
    email: "Enter an email address, such as name@example.com.",
  },
  setup: {
    title: "Set up Symbolon",
    intro: "Create the owner account. Only someone who can read this instance's logs has the setup token.",
    token: "Setup token",
    tokenHint: "The server printed it to its log when it started, or when this page was first opened.",
    tokenInvalid: "This setup token is wrong or has expired. A new one is in the server's log.",
    confirm: "Repeat the password",
    mismatch: "The passwords are not the same.",
    submit: "Create the owner account",
  },
  login: {
    title: "Sign in",
    submit: "Sign in",
    failed: "The email or the password is wrong.",
    disabled: "This account is disabled. Ask an administrator to enable it.",
  },
  authorize: {
    title: "Allow {app} to use your account?",
    wants: "{app} asks to:",
    returnTo: "Allowing sends you back to {host}.",
    signedInAs: "You are signed in as {email}.",
    allow: "Allow",
    deny: "Deny",
    invalid: "This sign-in link is not valid. Go back to the app and try again.",
    expired: "This sign-in took too long or was already finished. Go back to the app and try again.",
    noAccess: "Your account cannot use {app}. Ask an administrator for access.",
    noAccessTitle: "No access",
    back: "Back to {app}",
    loginFor: "Sign in to continue to {app}.",
  },
  scope: {
    openid: "Know who you are",
    profile: "See your name",
    email: "See your email address",
    address: "See your address",
    phone: "See your phone number",
    offline_access: "Stay connected to your account while you are away",
    roles: "See your roles",
    other: "Use the permission “{scope}”",
  },
  logout: {
    title: "Sign out?",
    confirm: "Sign out of {instance}?",
    confirmFor: "{app} asks to sign you out of {instance}.",
    signedOut: "You are signed out.",
    signedOutTitle: "Signed out",
    stay: "Stay signed in",
    invalid: "This sign-out link is not valid.",
  },
  home: {
    title: "Your account",
    signedInAs: "Signed in as {name}.",
    email: "Email: {email}",
  },
  error: {
    formExpired: "This form expired. Go back, reload the page and try again.",
    forbidden: "You are not allowed to do this.",
    notFound: "There is nothing here.",
    title: "Something went wrong",
  },
} as const;

/** The shape every dictionary has. */
export type Messages = typeof en;
