import { object, oneOf, optional, searchParams } from "@codenhub/validation";
import type { Appearance, Store } from "@symbolon/core";

export const APPEARANCE_SETTING = "appearance";

export const APPEARANCE_CHOICES = {
  theme: ["system", "light", "dark"],
  contrast: ["system", "standard", "more"],
  motion: ["system", "full", "reduce", "none"],
} as const;

export const APPEARANCE_FIELDS = ["theme", "contrast", "motion"] as const;

const choices = {
  theme: oneOf(APPEARANCE_CHOICES.theme),
  contrast: oneOf(APPEARANCE_CHOICES.contrast),
  motion: oneOf(APPEARANCE_CHOICES.motion),
};

const storedAppearance = object({
  theme: optional(choices.theme),
  contrast: optional(choices.contrast),
  motion: optional(choices.motion),
});

export const instanceAppearanceForm = searchParams(object(choices));
export const personalAppearanceForm = searchParams(
  object({
    theme: oneOf(["inherit", ...APPEARANCE_CHOICES.theme]),
    contrast: oneOf(["inherit", ...APPEARANCE_CHOICES.contrast]),
    motion: oneOf(["inherit", ...APPEARANCE_CHOICES.motion]),
  }),
);

export async function readAppearance(store: Store): Promise<Appearance> {
  const parsed = storedAppearance(await store.settings.get(APPEARANCE_SETTING));
  return parsed.ok ? parsed.value : {};
}
