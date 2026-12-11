// Small scenes for empty lists, results and error pages. Each is an inline SVG on a 160 × 120 box, drawn with
// 1.5 px rounded strokes in four tones that styles/illustrations.css maps to the theme and the instance's accent:
//
// - `ill-plate` is the soft accent tint behind the scene;
// - `ill-back` is a card set behind, quieter than the rest; `ill-front` hides what is behind it;
// - `ill-accent` strokes in the accent, `ill-tint` fills with a stronger tint of it, and `ill-solid` fills with it,
//   with `ill-on-solid` marks on top;
// - `ill-faint` is a quieter line, `ill-bar` a placeholder line of text, `ill-dot` a neutral dot, `ill-spark` an
//   accent sparkle, `ill-dash` a dashed line.
//
// Motion classes say how each part enters: `ill-draw` strokes itself in (with pathLength="1"), `ill-pop` pops in
// after the rest, staggered by `ill-2` to `ill-4`, `ill-rise` rises into place, and `ill-check` draws last. They are
// decoration, hidden from screen readers; the text beside them says what they show.

import { html, type Html } from "../web/html";

function drawing(name: string, body: Html): Html {
  return html`
    <svg class="ill ill-${name}" viewBox="0 0 160 120" width="160" height="120" aria-hidden="true" focusable="false">
      <circle class="ill-plate" cx="80" cy="60" r="46" />
      ${body}
    </svg>
  `;
}

function round(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** A four-pointed sparkle centered on x, y, reaching r out. */
function sparkle(x: number, y: number, r: number, delay: "" | " ill-2" | " ill-3" | " ill-4" = ""): Html {
  const k = r * 0.22;
  const [t, b, l, rt] = [round(y - r), round(y + r), round(x - r), round(x + r)];
  const [xs, ys] = [round(x), round(y)];
  const [xm, xp, ym, yp] = [round(x - k), round(x + k), round(y - k), round(y + k)];
  const d =
    `M${xs} ${t}C${xp} ${ym} ${xp} ${ym} ${rt} ${ys}C${xp} ${yp} ${xp} ${yp} ${xs} ${b}` +
    `C${xm} ${yp} ${xm} ${yp} ${l} ${ys}C${xm} ${ym} ${xm} ${ym} ${xs} ${t}z`;
  return html`
    <path class="ill-spark ill-pop${delay}" d="${d}" />
  `;
}

/** A solid accent badge with a check, centered on x, y. */
function checkBadge(x: number, y: number, delay: " ill-2" | " ill-3" = " ill-2"): Html {
  return html`
    <g class="ill-pop${delay}">
      <circle class="ill-solid" cx="${x}" cy="${y}" r="10" />
      <path class="ill-on-solid ill-bold" d="M${x - 4.5} ${y + 0.3}l3 3 6-6.5" />
    </g>
  `;
}

/** No users yet: a person's card in front of another, and a plus to add one. */
export function emptyUsers(): Html {
  return drawing(
    "users",
    html`
      <rect class="ill-back" x="56" y="20" width="76" height="38" rx="9" />
      <circle class="ill-faint" cx="72" cy="39" r="7.5" />
      <rect class="ill-bar" x="85" y="33" width="34" height="4" rx="2" />
      <rect class="ill-bar" x="85" y="42" width="22" height="4" rx="2" />
      <rect class="ill-front ill-draw" pathLength="1" x="26" y="48" width="92" height="46" rx="10" />
      <circle class="ill-tint ill-accent" cx="49" cy="71" r="12" />
      <circle class="ill-front ill-accent" cx="49" cy="67.5" r="4" />
      <path class="ill-accent" d="M41.5 79a7.5 7.5 0 0 1 15 0" />
      <rect class="ill-bar ill-bar-strong" x="70" y="63" width="34" height="4.5" rx="2.25" />
      <rect class="ill-bar" x="70" y="73.5" width="24" height="4" rx="2" />
      <g class="ill-pop ill-3">
        <circle class="ill-solid" cx="118" cy="92" r="10" />
        <path class="ill-on-solid ill-bold" d="M118 87.5v9M113.5 92h9" />
      </g>
      ${sparkle(30, 30, 5.5)} ${sparkle(140, 66, 3.5, " ill-2")}
      <circle class="ill-dot" cx="20" cy="62" r="1.75" />
    `,
  );
}

/** A search with no results: a magnifier over an empty list. */
export function emptySearch(): Html {
  return drawing(
    "search",
    html`
      <rect class="ill-back" x="46" y="16" width="80" height="66" rx="9" />
      <rect class="ill-front ill-draw" pathLength="1" x="28" y="26" width="84" height="72" rx="10" />
      <rect class="ill-faint ill-dash" x="37" y="36" width="66" height="14" rx="5" />
      <rect class="ill-faint ill-dash" x="37" y="55" width="66" height="14" rx="5" />
      <rect class="ill-faint ill-dash" x="37" y="74" width="40" height="14" rx="5" />
      <g class="ill-pop">
        <path class="ill-accent ill-handle" d="M117 83l11 11" />
        <circle class="ill-front ill-accent" cx="104" cy="70" r="18" />
        <circle class="ill-tint" cx="104" cy="70" r="13" />
        <path class="ill-front-line" d="M96.5 66a8.5 8.5 0 0 1 6-5" />
      </g>
      ${sparkle(132, 34, 5.5, " ill-2")} ${sparkle(22, 22, 3.5, " ill-3")}
      <circle class="ill-dot" cx="142" cy="54" r="1.75" />
    `,
  );
}

/** No invitations: an envelope with a card rising out of it. */
export function emptyInvitations(): Html {
  return drawing(
    "invitations",
    html`
      <path class="ill-back" d="M34 64l46-28 46 28v34a5 5 0 0 1-5 5H39a5 5 0 0 1-5-5z" />
      <g class="ill-rise">
        <rect class="ill-front" x="50" y="18" width="60" height="58" rx="7" />
        <circle class="ill-tint ill-accent" cx="63" cy="33" r="6" />
        <rect class="ill-bar ill-bar-strong" x="74" y="28" width="26" height="4" rx="2" />
        <rect class="ill-bar" x="74" y="35.5" width="17" height="4" rx="2" />
        <rect class="ill-bar" x="58" y="48" width="44" height="4" rx="2" />
        <rect class="ill-bar" x="58" y="56" width="32" height="4" rx="2" />
      </g>
      <path class="ill-front ill-draw" pathLength="1" d="M34 64l46 27 46-27v34a5 5 0 0 1-5 5H39a5 5 0 0 1-5-5z" />
      <path class="ill-faint" d="M37 101l29-20M123 101l-29-20" />
      ${sparkle(132, 32, 5.5)} ${sparkle(28, 42, 3.5, " ill-2")}
      <circle class="ill-dot" cx="140" cy="62" r="1.75" />
      <circle class="ill-spark ill-pop ill-3" cx="22" cy="24" r="1.75" />
    `,
  );
}

/** No apps: a window of app tiles, with a dashed one to add. */
export function emptyApps(): Html {
  return drawing(
    "apps",
    html`
      <rect class="ill-back" x="40" y="12" width="102" height="72" rx="10" />
      <rect class="ill-front ill-draw" pathLength="1" x="20" y="24" width="108" height="82" rx="10" />
      <path class="ill-faint" d="M20 38h108" />
      <circle class="ill-dot" cx="29.5" cy="31" r="1.75" />
      <circle class="ill-dot" cx="36" cy="31" r="1.75" />
      <circle class="ill-dot" cx="42.5" cy="31" r="1.75" />
      <rect class="ill-back" x="32" y="47" width="22" height="22" rx="6.5" />
      <circle class="ill-faint" cx="43" cy="58" r="4.5" />
      <g class="ill-pop">
        <rect class="ill-tint ill-accent" x="63" y="47" width="22" height="22" rx="6.5" />
        <path class="ill-accent" d="M74 52.5l5 9h-10z" />
      </g>
      <rect class="ill-back" x="94" y="47" width="22" height="22" rx="6.5" />
      <rect class="ill-faint" x="100.5" y="53.5" width="9" height="9" rx="2" />
      <rect class="ill-back" x="32" y="76" width="22" height="22" rx="6.5" />
      <path class="ill-faint" d="M38 84h10M38 89h6" />
      <rect class="ill-back" x="63" y="76" width="22" height="22" rx="6.5" />
      <path class="ill-faint" d="M69 92l4-5 3 3 4-5" />
      <g class="ill-pop ill-2">
        <rect class="ill-accent ill-dash" x="94" y="76" width="22" height="22" rx="6.5" />
        <path class="ill-accent" d="M105 82.5v9M100.5 87h9" />
      </g>
      ${sparkle(138, 98, 4.5, " ill-3")} ${sparkle(16, 56, 3.5, " ill-4")}
    `,
  );
}

/** No roles: a shield with a person on it, beside a role's tag. */
export function emptyRoles(): Html {
  return drawing(
    "roles",
    html`
      <g class="ill-back" transform="rotate(10 112 60)">
        <rect x="90" y="30" width="44" height="60" rx="8" />
        <rect class="ill-bar" x="105" y="37" width="14" height="4" rx="2" />
        <rect class="ill-bar" x="100" y="70" width="24" height="4" rx="2" />
        <rect class="ill-bar" x="104" y="78" width="16" height="4" rx="2" />
      </g>
      <path
        class="ill-front ill-draw"
        pathLength="1"
        d="M72 18l30 10.5V56c0 20-12.5 33-30 41-17.5-8-30-21-30-41V28.5z"
      />
      <path class="ill-tint" d="M72 26l23 8v22c0 15.5-9.5 26-23 32.5-13.5-6.5-23-17-23-32.5V34z" />
      <path class="ill-front ill-accent" d="M59 75a13 13 0 0 1 26 0z" />
      <circle class="ill-front ill-accent" cx="72" cy="50" r="7.5" />
      ${checkBadge(100, 86, " ill-3")}
      <g class="ill-pop ill-2">
        <rect class="ill-front" x="10" y="60" width="34" height="13" rx="6.5" />
        <circle class="ill-spark" cx="17.5" cy="66.5" r="2.25" />
        <rect class="ill-bar" x="23" y="64.5" width="15" height="4" rx="2" />
      </g>
      ${sparkle(120, 20, 5)} ${sparkle(28, 32, 3.5, " ill-4")}
    `,
  );
}

/** An empty audit log: a clipboard with a timeline of ticks. */
export function emptyAudit(): Html {
  return drawing(
    "audit",
    html`
      <rect class="ill-back" transform="rotate(7 92 64)" x="58" y="22" width="68" height="84" rx="9" />
      <rect class="ill-front ill-draw" pathLength="1" x="38" y="18" width="72" height="90" rx="10" />
      <rect class="ill-back ill-line" x="60" y="11" width="28" height="13" rx="4.5" />
      <path class="ill-faint" d="M54 40v52" />
      <rect class="ill-bar ill-bar-strong" x="67" y="35" width="30" height="4" rx="2" />
      <rect class="ill-bar" x="67" y="42" width="19" height="3.5" rx="1.75" />
      <rect class="ill-bar ill-bar-strong" x="67" y="53" width="26" height="4" rx="2" />
      <rect class="ill-bar" x="67" y="60" width="22" height="3.5" rx="1.75" />
      <rect class="ill-bar" x="67" y="71" width="28" height="4" rx="2" />
      <rect class="ill-bar" x="67" y="78" width="16" height="3.5" rx="1.75" />
      <circle class="ill-front ill-faint ill-dash" cx="54" cy="94" r="4.5" />
      <rect class="ill-bar" x="67" y="92" width="20" height="4" rx="2" />
      <g class="ill-pop">
        <circle class="ill-solid" cx="54" cy="40" r="6.5" />
        <path class="ill-on-solid" d="M51.2 40.2l2 2 3.8-4" />
      </g>
      <g class="ill-pop ill-2">
        <circle class="ill-solid" cx="54" cy="58" r="6.5" />
        <path class="ill-on-solid" d="M51.2 58.2l2 2 3.8-4" />
      </g>
      <circle class="ill-tint ill-accent ill-pop ill-3" cx="54" cy="76" r="6.5" />
      ${sparkle(126, 18, 5, " ill-3")} ${sparkle(24, 96, 3.5, " ill-4")}
      <circle class="ill-dot" cx="22" cy="40" r="1.75" />
    `,
  );
}

/** No sessions: a laptop and a phone. */
export function emptySessions(): Html {
  return drawing(
    "sessions",
    html`
      <rect class="ill-front ill-draw" pathLength="1" x="18" y="24" width="92" height="60" rx="7" />
      <rect class="ill-tint" x="24" y="30" width="80" height="48" rx="3" />
      <rect class="ill-front" x="32" y="38" width="44" height="32" rx="4" stroke="none" />
      <circle class="ill-tint ill-accent" cx="42" cy="50" r="5" />
      <rect class="ill-bar ill-bar-strong" x="51" y="46" width="18" height="3.5" rx="1.75" />
      <rect class="ill-bar" x="51" y="52" width="12" height="3.5" rx="1.75" />
      <rect class="ill-bar" x="38" y="61" width="31" height="3.5" rx="1.75" />
      <path class="ill-front ill-draw" pathLength="1" d="M8 84h112v2a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5z" />
      <path class="ill-faint" d="M56 87.5h16" />
      <rect class="ill-front ill-draw" pathLength="1" x="106" y="44" width="36" height="62" rx="8" />
      <rect class="ill-tint" x="110.5" y="51" width="27" height="48" rx="4" />
      <path class="ill-faint" d="M120 47.5h8" />
      <g class="ill-pop ill-2">
        <circle class="ill-solid" cx="124" cy="70" r="9" />
        <circle class="ill-on-solid" cx="124" cy="67.5" r="2.5" />
        <path class="ill-on-solid" d="M119.5 75a4.5 4.5 0 0 1 9 0" />
      </g>
      <rect class="ill-bar ill-bar-front" x="116" y="86" width="16" height="3.5" rx="1.75" />
      ${sparkle(140, 26, 5, " ill-3")} ${sparkle(22, 14, 3.5, " ill-4")}
    `,
  );
}

/** No connected apps: two app tiles linked by a dashed line. */
export function emptyConnectedApps(): Html {
  return drawing(
    "connected-apps",
    html`
      <rect class="ill-back" x="24" y="44" width="42" height="42" rx="12" />
      <rect class="ill-back" x="100" y="44" width="42" height="42" rx="12" />
      <path class="ill-accent ill-dash" d="M62 59h36" />
      <rect class="ill-front ill-draw" pathLength="1" x="18" y="38" width="42" height="42" rx="12" />
      <circle class="ill-front" cx="39" cy="53" r="5.5" />
      <path d="M29.5 70a9.5 9.5 0 0 1 19 0" />
      <g class="ill-pop">
        <rect class="ill-tint ill-accent" x="94" y="38" width="42" height="42" rx="12" />
        <rect class="ill-accent" x="105" y="49" width="8" height="8" rx="2" />
        <rect class="ill-accent" x="117" y="49" width="8" height="8" rx="2" />
        <rect class="ill-accent" x="105" y="61" width="8" height="8" rx="2" />
        <rect class="ill-solid" x="117" y="61" width="8" height="8" rx="2" />
      </g>
      <g class="ill-pop ill-2">
        <circle class="ill-solid" cx="80" cy="59" r="9" />
        <path class="ill-on-solid" d="M75.5 56.5h9l-2.5-2.5M84.5 61.5h-9l2.5 2.5" />
      </g>
      ${sparkle(126, 24, 5, " ill-3")} ${sparkle(30, 24, 3.5, " ill-4")}
      <circle class="ill-dot" cx="80" cy="96" r="1.75" />
    `,
  );
}

/** A message on its way: an envelope and a paper plane leaving it, with its trail. */
export function mailSent(): Html {
  return drawing(
    "mail-sent",
    html`
      <path class="ill-accent ill-dash" d="M60 58c-6-18 12-30 26-20 9 7-2 16-6 8-4-9 12-14 22-8" />
      <rect class="ill-front ill-draw" pathLength="1" x="20" y="60" width="72" height="46" rx="7" />
      <path class="ill-line" d="M22.5 63.5L56 86l33.5-22.5" />
      <path class="ill-faint" d="M23 103l24-18M89 103L65 85" />
      <g class="ill-pop">
        <path class="ill-front ill-accent" d="M142 20l-42 18 14 7 7 17z" />
        <path class="ill-tint" d="M142 20l-28 25 7 17z" />
        <path class="ill-accent" d="M142 20l-42 18 14 7 7 17zM142 20l-28 25" />
      </g>
      ${sparkle(128, 76, 5, " ill-2")} ${sparkle(24, 32, 3.5, " ill-3")}
      <circle class="ill-dot" cx="40" cy="20" r="1.75" />
    `,
  );
}

/** Done: a check drawing itself in a circle, with a small burst. */
export function success(): Html {
  return drawing(
    "success",
    html`
      <circle class="ill-tint ill-pop" cx="80" cy="60" r="31" />
      <circle class="ill-solid ill-pop" cx="80" cy="60" r="22" />
      <path class="ill-on-solid ill-bold ill-check" pathLength="1" d="M70 60.5l7 7 13.5-14" />
      <path
        class="ill-accent ill-pop ill-4"
        d="M112.3 73.4L117.9 75.7M93.4 92.3L95.7 97.9M66.6 92.3L64.3 97.9M47.7 73.4L42.1 75.7M47.7 46.6L42.1 44.3M66.6 27.7L64.3 22.1M93.4 27.7L95.7 22.1M112.3 46.6L117.9 44.3"
      />
      ${sparkle(130, 26, 5, " ill-4")} ${sparkle(30, 94, 4, " ill-4")}
      <circle class="ill-spark ill-pop ill-4" cx="134" cy="92" r="2" />
      <circle class="ill-dot" cx="26" cy="30" r="1.75" />
    `,
  );
}

/** Protected: a shield with a check. */
export function shieldCheck(): Html {
  return drawing(
    "shield-check",
    html`
      <path class="ill-front ill-draw" pathLength="1" d="M80 16l32 11v29c0 21-13 35-32 44-19-9-32-23-32-44V27z" />
      <path class="ill-tint" d="M80 24.5l24.5 8.5v23c0 16.5-10 28-24.5 35.5C65.5 84 55.5 72.5 55.5 56V33z" />
      <path class="ill-accent ill-bold ill-check" pathLength="1" d="M68.5 58l8 8 15-16" />
      ${sparkle(124, 28, 5.5, " ill-2")} ${sparkle(36, 86, 4, " ill-3")}
      <circle class="ill-spark ill-pop ill-4" cx="130" cy="80" r="2" />
      <circle class="ill-dot" cx="32" cy="34" r="1.75" />
    `,
  );
}

/** A key being replaced: a key inside two turning arrows. */
export function keyRotate(): Html {
  return drawing(
    "key-rotate",
    html`
      <path class="ill-accent ill-draw" pathLength="1" d="M42.4 46.3a40 40 0 0 1 75.2 0" />
      <path class="ill-accent ill-draw" pathLength="1" d="M117.6 73.7a40 40 0 0 1-75.2 0" />
      <g class="ill-pop ill-2">
        <path class="ill-accent" d="M119.9 38l-2.3 8.3-7.1-4.9" />
        <path class="ill-accent" d="M40.1 82l2.3-8.3 7.1 4.9" />
      </g>
      <g class="ill-pop">
        <path class="ill-front" d="M72 55.5h36a4.5 4.5 0 0 1 0 9h-3v7h-7.5v-7h-4.5v4.5h-6.5v-4.5H72z" />
        <circle class="ill-tint ill-accent" cx="60" cy="60" r="14.5" />
        <circle class="ill-front ill-accent" cx="55.5" cy="60" r="4.5" />
      </g>
      ${sparkle(132, 22, 4.5, " ill-3")} ${sparkle(26, 100, 3.5, " ill-4")}
      <circle class="ill-dot" cx="138" cy="96" r="1.75" />
    `,
  );
}

/** Not found: a folded map with a dashed path ending in a question mark. */
export function notFound(): Html {
  return drawing(
    "not-found",
    html`
      <path class="ill-front ill-draw" pathLength="1" d="M24 30l34-8v70l-34 8z" />
      <path class="ill-back ill-line ill-draw" pathLength="1" d="M58 22l44 8v70l-44-8z" />
      <path class="ill-front ill-draw" pathLength="1" d="M102 30l34-8v70l-34 8z" />
      <path class="ill-faint" d="M31 44l18-4M31 52l11-2.5M66 40l28 5M110 72l18-4" />
      <path class="ill-accent ill-dash" d="M38 84c10-4 14-16 28-16s18 10 30 2c6-4 9-10 11-16" />
      <circle class="ill-front ill-accent" cx="37" cy="84.5" r="3.5" />
      <g class="ill-pop ill-2">
        <path class="ill-solid" d="M110 54c-1-4.5-12-10.5-12-20a12 12 0 0 1 24 0c0 9.5-11 15.5-12 20z" />
        <path class="ill-on-solid" d="M106.2 31.2a3.9 3.9 0 1 1 5.3 3.6c-.9.4-1.5 1.1-1.5 2.1v.7" />
        <circle class="ill-on-solid-fill" cx="110" cy="41.6" r="1.2" />
      </g>
      <circle class="ill-dot" cx="142" cy="102" r="1.75" />
      <circle class="ill-dot" cx="16" cy="18" r="1.75" />
    `,
  );
}

/** No access: a padlock. */
export function forbidden(): Html {
  return drawing(
    "forbidden",
    html`
      <path class="ill-back ill-line" d="M62 58V44a18 18 0 0 1 36 0v14h-7V44a11 11 0 0 0-22 0v14z" />
      <rect class="ill-front ill-draw" pathLength="1" x="48" y="54" width="64" height="48" rx="11" />
      <path class="ill-faint" d="M56 64v10" />
      <g class="ill-pop">
        <circle class="ill-solid" cx="80" cy="74" r="6" />
        <rect class="ill-solid" x="77.5" y="75" width="5" height="13" rx="2.5" />
      </g>
      <circle class="ill-faint ill-pop ill-2" cx="128" cy="36" r="4" />
      <circle class="ill-faint ill-pop ill-3" cx="32" cy="84" r="3" />
      <circle class="ill-dot" cx="30" cy="32" r="1.75" />
      <circle class="ill-dot" cx="134" cy="92" r="1.75" />
    `,
  );
}

/** Signed out: an open door with an arrow leaving it. */
export function signedOut(): Html {
  return drawing(
    "signed-out",
    html`
      <path class="ill-faint" d="M22 106h116" />
      <rect class="ill-tint ill-line ill-draw" pathLength="1" x="42" y="20" width="48" height="86" rx="3" />
      <path class="ill-front ill-draw" pathLength="1" d="M42 20l24-6v94l-24-2z" />
      <circle class="ill-dot ill-dot-strong" cx="60" cy="62" r="2" />
      <g class="ill-pop ill-2">
        <path class="ill-accent ill-bold" d="M76 62h50" />
        <path class="ill-accent ill-bold" d="M117 53l9 9-9 9" />
      </g>
      ${sparkle(126, 30, 5, " ill-3")} ${sparkle(24, 40, 3.5, " ill-4")}
      <circle class="ill-dot" cx="132" cy="88" r="1.75" />
    `,
  );
}

/** Expired: an hourglass whose sand has run out, and a clock. */
export function expired(): Html {
  return drawing(
    "expired",
    html`
      <path
        class="ill-front ill-draw"
        pathLength="1"
        d="M58 22c0 20 17 25 17 38s-17 18-17 38h44c0-20-17-25-17-38s17-18 17-38z"
      />
      <path class="ill-tint ill-accent" d="M62.5 98c1.5-9 12-14 17.5-16 5.5 2 16 7 17.5 16z" />
      <path class="ill-accent ill-dash" d="M80 64v14" />
      <rect class="ill-front" x="52" y="15" width="56" height="9" rx="4.5" />
      <rect class="ill-front" x="52" y="96" width="56" height="9" rx="4.5" />
      <g class="ill-pop ill-2">
        <circle class="ill-solid" cx="114" cy="84" r="12" />
        <path class="ill-on-solid" d="M114 77.5V84l4.5 3" />
      </g>
      <circle class="ill-faint ill-pop ill-3" cx="36" cy="34" r="3.5" />
      <circle class="ill-dot" cx="130" cy="30" r="1.75" />
      <circle class="ill-dot" cx="30" cy="88" r="1.75" />
    `,
  );
}

/** Something went wrong: a cloud with a warning sign. */
export function error(): Html {
  return drawing(
    "error",
    html`
      <path
        class="ill-front ill-draw"
        pathLength="1"
        d="M50 90a18.5 18.5 0 0 1 3-36.6A27 27 0 0 1 105 49a20.5 20.5 0 0 1 4 41z"
      />
      <g class="ill-pop">
        <path class="ill-solid ill-round" d="M80 55l14 24H66z" />
        <path class="ill-on-solid ill-bold" d="M80 63.5v6.5" />
        <circle class="ill-on-solid-fill" cx="80" cy="74.5" r="1.4" />
      </g>
      <path class="ill-accent ill-pop ill-2" d="M121 34l5-5M125 43h7M114 26v-7" />
      <circle class="ill-faint ill-pop ill-3" cx="30" cy="36" r="3.5" />
      <circle class="ill-dot" cx="138" cy="94" r="1.75" />
      <circle class="ill-dot" cx="24" cy="98" r="1.75" />
    `,
  );
}
