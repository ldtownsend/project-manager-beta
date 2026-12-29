import { createInstance } from "i18next";
import { useTranslation } from "react-i18next";

const en = {
  close: "Close",
  loading: "Loading",
  details: "Details",
  dropFiles: "Drop files to attach",
  scrollToEnd: "Scroll to end",
  copied: "Copied",
  copyReply: "Copy reply",
  jumpToMessage: "Scroll to this message",
  toolFailed: "failed",
  approval: {
    cut_one: "… {{hidden}} character in the middle is not shown. The text ends with:",
    cut_other: "… {{hidden}} characters in the middle are not shown. The text ends with:",
    scroll: "Scroll to read all of it.",
    scrollParts: "Scroll each part to read all of it.",
  },
  models: {
    choose: "Choose model",
    search: "Search models",
    none: "No models found",
  },
  plan: {
    badge: "Plan",
    label: "Plan: {{title}}",
    untitled: "Proposed plan",
    copy: "Copy plan",
    expand: "Expand plan",
    collapse: "Collapse plan",
  },
  wizard: {
    progress: "Setup progress",
    step: "{{step}}, step {{number}}",
    stepWithSummary: "{{step}}, step {{number}}, {{summary}}",
  },
  color: {
    plane: "{{label}} saturation and brightness",
    instructions:
      "Use arrow keys to adjust the focused value. Hold Shift for larger steps. Use Home and End for the minimum and maximum. Press Tab to move between saturation and brightness.",
    saturation: "{{label}} saturation",
    brightness: "{{label}} brightness",
    saturationValue: "Saturation {{value}}%",
    brightnessValue: "Brightness {{value}}%",
  },
  notice: {
    details: "Notice details",
    showFullTitle: "Show full title: {{title}}",
    showTitleDetails: "Show title details",
    showDetailsOf: "Show details: {{title}}",
    showDetails: "Show notice details",
    dismiss: "Dismiss warning",
  },
} as const;

/**
 * The package's own i18next instance, ready at import. It is not the global one, which the
 * Spreadsheet grid's library may use, so neither can change the other's language or strings.
 */
export const chatUiI18n = createInstance({
  lng: "en",
  fallbackLng: "en",
  resources: { en: { translation: en } },
  // React escapes what it renders.
  interpolation: { escapeValue: false },
  initAsync: false,
});
void chatUiI18n.init();

/** The `t` for the package's strings. */
export function useChatUiText() {
  return useTranslation(undefined, { i18n: chatUiI18n }).t;
}
