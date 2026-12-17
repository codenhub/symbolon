// Where the site's links go. Until the docs have a site of their own, they point at the documents in the
// repository, on `main` (docs/specs/website.md, "Docs").

export const REPOSITORY = "https://github.com/codenhub/symbolon";

const doc = (path: string) => `${REPOSITORY}/blob/main/${path}`;

export const LINKS = {
  repository: REPOSITORY,
  releases: `${REPOSITORY}/releases`,
  operatorGuide: doc("docs/guides/operator.md"),
  integrationGuide: doc("docs/guides/integration.md"),
  conformance: doc("docs/conformance.md"),
  roadmap: doc("docs/roadmap.md"),
  name: doc("docs/name.md"),
  security: doc("SECURITY.md"),
  contributing: doc("CONTRIBUTING.md"),
  license: doc("LICENSE"),
  coden: "https://coden.agency",
} as const;
