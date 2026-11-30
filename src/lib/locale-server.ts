import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { isLocale, type Locale } from "./locales";
import { ui, type UiKey } from "./ui-dictionaries";
export const currentLocale = cache(async (): Promise<Locale> => {
  try {
    const value = (await headers()).get("x-riway-locale");
    return isLocale(value) ? value : "en";
  } catch {
    return "en";
  }
});

export async function localizedTitle(englishTitle: string, key: UiKey) {
  const locale = await currentLocale();
  return { title: locale === "en" ? englishTitle : ui(locale, key) };
}
