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
