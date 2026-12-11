// Small line drawings for empty lists, results and error pages. Each is an inline SVG on a 120 × 96 box drawn with
// 1.5 px rounded strokes in the text's color. Its classes, styled in styles/components.css, do the rest: `ill-accent`
// strokes in the instance's accent, `ill-soft` fills with a 12% tint of it, `ill-surface` fills with the page's ground
// so a shape hides what is behind it, `ill-faint` is a quieter line, `ill-dash` is dashed, and `ill-draw` draws its
// stroke in as the drawing appears. They are decoration, hidden from screen readers; the text beside them says what
// they show.

import { html, type Html } from "../web/html";

function drawing(name: string, body: Html): Html {
  return html`
    <svg class="ill ill-${name}" viewBox="0 0 120 96" width="120" height="96" aria-hidden="true" focusable="false">
      ${body}
    </svg>
  `;
}

const BACKDROP = html`
  <circle class="ill-soft" cx="60" cy="48" r="36" />
`;

/** No users yet: two people and a plus. */
export function emptyUsers(): Html {
  return drawing(
    "users",
    html`
      ${BACKDROP}
      <circle class="ill-faint" cx="73" cy="35" r="8.5" />
      <path class="ill-faint" d="M59 63.5a14 14 0 0 1 28 0" />
      <path class="ill-surface" d="M33 75a18 18 0 0 1 36 0z" />
      <circle class="ill-surface" cx="51" cy="40" r="10" />
      <circle class="ill-surface ill-accent" cx="80" cy="68" r="9.5" />
      <path class="ill-accent ill-draw" pathLength="1" d="M80 63.5v9M75.5 68h9" />
    `,
  );
}

/** A search with no results: a magnifier over nothing. */
export function emptySearch(): Html {
  return drawing(
    "search",
    html`
      ${BACKDROP}
      <path class="ill-surface" d="M66.4 60.6l3.2-3.2 14 14a2.26 2.26 0 0 1-3.2 3.2z" />
      <circle class="ill-surface" cx="54" cy="45" r="18" />
      <circle class="ill-faint" cx="54" cy="45" r="13" />
      <path class="ill-accent ill-draw" pathLength="1" d="M89 22v8M85 26h8M30 62v6M27 65h6" />
    `,
  );
}

/** No invitations: a letter rising from its envelope. */
export function emptyInvitations(): Html {
  return drawing(
    "invitations",
    html`
      ${BACKDROP}
      <path class="ill-surface" d="M34 51l26-20 26 20" />
      <rect class="ill-surface" x="42" y="22" width="36" height="38" rx="3" />
      <circle class="ill-accent" cx="51" cy="32" r="3.5" />
      <path class="ill-faint" d="M58 30.5h12M58 34.5h8M49 43h22M49 48h16" />
      <path class="ill-surface" d="M34 51l26 18 26-18v25a3 3 0 0 1-3 3H37a3 3 0 0 1-3-3z" />
    `,
  );
}

/** No apps: three tiles and a dashed one to add. */
export function emptyApps(): Html {
  return drawing(
    "apps",
    html`
      ${BACKDROP}
      <rect class="ill-surface" x="35" y="23" width="22" height="22" rx="6" />
      <circle class="ill-faint" cx="46" cy="34" r="4.5" />
      <rect class="ill-surface" x="63" y="23" width="22" height="22" rx="6" />
      <path class="ill-faint" d="M74 29.5l5 9h-10z" />
      <rect class="ill-surface" x="35" y="51" width="22" height="22" rx="6" />
      <rect class="ill-faint" x="41.5" y="57.5" width="9" height="9" rx="1.5" />
      <rect class="ill-accent ill-dash" x="63" y="51" width="22" height="22" rx="6" />
      <path class="ill-accent ill-draw" pathLength="1" d="M74 57.5v9M69.5 62h9" />
    `,
  );
}

/** No roles: a shield with a person on it. */
export function emptyRoles(): Html {
  return drawing(
    "roles",
    html`
      ${BACKDROP}
      <path class="ill-surface" d="M60 17l24 8.5V44c0 16-10 27-24 33-14-6-24-17-24-33V25.5z" />
      <circle class="ill-accent" cx="60" cy="40" r="6" />
      <path class="ill-accent ill-draw" pathLength="1" d="M49.5 60.5a10.5 10.5 0 0 1 21 0" />
    `,
  );
}

/** An empty audit log: a clipboard with lines to fill. */
export function emptyAudit(): Html {
  return drawing(
    "audit",
    html`
      ${BACKDROP}
      <rect class="ill-surface" x="38" y="20" width="44" height="58" rx="5" />
      <rect class="ill-surface" x="50" y="16" width="20" height="8" rx="3" />
      <circle class="ill-accent" cx="48" cy="37" r="2" />
      <path class="ill-accent ill-draw" pathLength="1" d="M54 37h18" />
      <circle class="ill-faint" cx="48" cy="48" r="2" />
      <path class="ill-faint" d="M54 48h14" />
      <circle class="ill-faint" cx="48" cy="59" r="2" />
      <path class="ill-faint" d="M54 59h16" />
    `,
  );
}

/** No sessions: a laptop and a phone. */
export function emptySessions(): Html {
  return drawing(
    "sessions",
    html`
      ${BACKDROP}
      <rect class="ill-surface" x="27" y="27" width="50" height="34" rx="3" />
      <path class="ill-surface" d="M20 65h64v.5a4 4 0 0 1-4 4H24a4 4 0 0 1-4-4z" />
      <path class="ill-faint" d="M34 36h20M34 42h14" />
      <rect class="ill-surface" x="76" y="38" width="20" height="36" rx="4" />
      <path class="ill-faint" d="M83 43h6" />
      <circle class="ill-accent" cx="86" cy="62" r="4" />
      <path class="ill-accent ill-draw" pathLength="1" d="M84.2 62l1.3 1.3 2.4-2.6" />
    `,
  );
}

/** No connected apps: two tiles joined by a dashed line. */
export function emptyConnectedApps(): Html {
  return drawing(
    "connected-apps",
    html`
      ${BACKDROP}
      <path class="ill-faint ill-dash" d="M50 48h20" />
      <rect class="ill-surface" x="22" y="34" width="28" height="28" rx="8" />
      <circle class="ill-faint" cx="36" cy="44" r="4" />
      <path class="ill-faint" d="M29.5 55.5a6.5 6.5 0 0 1 13 0" />
      <rect class="ill-surface ill-accent" x="70" y="34" width="28" height="28" rx="8" />
      <path
        class="ill-accent ill-draw"
        pathLength="1"
        d="M78 42h4.5v4.5H78zM85.5 42H90v4.5h-4.5zM78 49.5h4.5V54H78zM85.5 49.5H90V54h-4.5z"
      />
      <circle class="ill-surface" cx="60" cy="48" r="3.5" />
    `,
  );
}

/** A message on its way: an envelope and a paper plane leaving it. */
export function mailSent(): Html {
  return drawing(
    "mail-sent",
    html`
      ${BACKDROP}
      <path class="ill-faint ill-dash" d="M52 45c0-7 5-11 12-11.5" />
      <rect class="ill-surface" x="24" y="46" width="44" height="30" rx="3" />
      <path class="ill-faint" d="M24.5 48.5L46 63l21.5-14.5" />
      <path class="ill-surface ill-accent" d="M97 20L66 33.5l13 5 5.5 13z" />
      <path class="ill-accent ill-draw" pathLength="1" d="M97 20L79 38.5v8" />
    `,
  );
}

/** Done: a check drawing itself in a circle. */
export function success(): Html {
  return drawing(
    "success",
    html`
      ${BACKDROP}
      <circle class="ill-surface ill-accent ill-draw" pathLength="1" cx="60" cy="48" r="24" />
      <path class="ill-accent ill-draw ill-draw-late" pathLength="1" d="M49.5 48.5l7 7 14-14.5" />
    `,
  );
}

/** Protected: a shield with a check. */
export function shieldCheck(): Html {
  return drawing(
    "shield-check",
    html`
      ${BACKDROP}
      <path class="ill-surface" d="M60 17l24 8.5V44c0 16-10 27-24 33-14-6-24-17-24-33V25.5z" />
      <path class="ill-accent ill-draw" pathLength="1" d="M50 46l7 7 13-14" />
    `,
  );
}

/** A key being replaced: a key inside two turning arrows. */
export function keyRotate(): Html {
  return drawing(
    "key-rotate",
    html`
      ${BACKDROP}
      <path class="ill-accent ill-draw" pathLength="1" d="M89.4 31A34 34 0 0 0 30.6 31" />
      <path class="ill-accent" d="M29.3 22.6l1.3 8.4 8.4-1.4" />
      <path class="ill-accent ill-draw" pathLength="1" d="M30.6 65A34 34 0 0 0 89.4 65" />
      <path class="ill-accent" d="M90.7 73.4l-1.3-8.4-8.4 1.4" />
      <circle class="ill-surface" cx="47" cy="48" r="9" />
      <circle class="ill-faint" cx="47" cy="48" r="2.5" />
      <path d="M56 48h21M72 48v6M66 48v4" />
    `,
  );
}

/** Not found: a compass. */
export function notFound(): Html {
  return drawing(
    "not-found",
    html`
      ${BACKDROP}
      <circle class="ill-surface" cx="60" cy="48" r="27" />
      <path class="ill-faint" d="M60 23.5v4M60 68.5v4M35.5 48h4M80.5 48h4" />
      <path class="ill-accent-fill" d="M60 31l6 17H54z" />
      <path d="M54 48h12l-6 17z" />
      <circle class="ill-surface" cx="60" cy="48" r="2" />
    `,
  );
}

/** No access: a padlock. */
export function forbidden(): Html {
  return drawing(
    "forbidden",
    html`
      ${BACKDROP}
      <path d="M48 45v-8a12 12 0 0 1 24 0v8" />
      <rect class="ill-surface" x="39" y="44" width="42" height="32" rx="6" />
      <circle class="ill-accent" cx="60" cy="57" r="3.5" />
      <path class="ill-accent" d="M60 60.5v5" />
    `,
  );
}

/** Signed out: an open door with an arrow leaving it. */
export function signedOut(): Html {
  return drawing(
    "signed-out",
    html`
      ${BACKDROP}
      <path class="ill-faint" d="M28 78h56" />
      <path class="ill-surface" d="M38 78V23a3 3 0 0 1 3-3h22a3 3 0 0 1 3 3v55" />
      <path class="ill-surface" d="M38 20l14 5v57l-14-4z" />
      <circle cx="48.5" cy="52" r="1.25" />
      <path class="ill-accent ill-draw" pathLength="1" d="M60 49h30" />
      <path class="ill-accent" d="M83.5 42.5L90 49l-6.5 6.5" />
    `,
  );
}

/** Expired: an hourglass whose sand has run out. */
export function expired(): Html {
  return drawing(
    "expired",
    html`
      ${BACKDROP}
      <path class="ill-surface" d="M47 20v6c0 9 13 14 13 22s-13 13-13 22v6h26v-6c0-9-13-14-13-22s13-13 13-22v-6z" />
      <path class="ill-soft-strong" d="M50.5 76c0-5.5 9.5-9 9.5-13 0 4 9.5 7.5 9.5 13z" />
      <path class="ill-accent" d="M60 50v12" />
      <path d="M43 20h34M43 76h34" />
    `,
  );
}

/** Something went wrong: a cloud with a warning sign. */
export function error(): Html {
  return drawing(
    "error",
    html`
      ${BACKDROP}
      <path class="ill-surface" d="M38 68h44a14 14 0 0 0 1.5-27.9 20 20 0 0 0-38.3-3.6A16 16 0 0 0 38 68z" />
      <path class="ill-accent" d="M60 44l10.5 18h-21z" />
      <path class="ill-accent" d="M60 50.5v5" />
      <circle class="ill-accent-fill" cx="60" cy="58.75" r="0.9" />
    `,
  );
}
