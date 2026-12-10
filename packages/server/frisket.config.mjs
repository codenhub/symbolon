// What `frisket build` writes for scripts/build-styles.mjs: the @codenhub/styles rules and the Phosphor icons the
// page templates name, and nothing else.
import phosphor from "@codenhub/icons/data/phosphor";
import icons from "@codenhub/icons/frisket";
import styles from "@codenhub/styles/frisket";

export default {
  sources: [styles(), icons({ defaultPrefix: "phosphor", families: [phosphor] })],
  content: ["src/pages/**/*.ts", "src/admin/**/*.ts"],
};
