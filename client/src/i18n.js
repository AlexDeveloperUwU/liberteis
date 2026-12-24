import { createI18n } from "vue-i18n";

const localeLoaders = import.meta.glob("./locales/*/index.js", { import: "default" });

const loadedLocales = new Set();

async function loadLocaleMessages(localeCodes) {
  const entries = await Promise.all(
    localeCodes
      .filter((locale) => localeLoaders[`./locales/${locale}/index.js`])
      .map(async (locale) => [locale, await localeLoaders[`./locales/${locale}/index.js`]()]),
  );

  return Object.fromEntries(entries);
}

/**
 * Starts downloading the messages the app will most likely need, so they are ready when the i18n instance is created.
 */
function preloadMessages(locale) {
  loadLocaleMessages([locale, "gl"]).catch(() => {});
}

let i18n;

async function ensureLocaleLoaded(locale) {
  if (loadedLocales.has(locale)) return;

  const messages = await loadLocaleMessages([locale]);
  if (messages[locale]) {
    i18n.global.setLocaleMessage(locale, messages[locale]);
  }
  loadedLocales.add(locale);
}

async function createI18nInstance(mainStore) {
  const localesToLoad = mainStore.locale === "gl" ? ["gl"] : [mainStore.locale, "gl"];
  const messages = await loadLocaleMessages(localesToLoad);
  localesToLoad.forEach((locale) => loadedLocales.add(locale));

  i18n = createI18n({
    legacy: false,
    locale: mainStore.locale,
    fallbackLocale: "gl",
    messages,
  });

  // mainStore is a setup store: its mutations are always type "direct" (plain `.value =`
  // assignments), so `mutation.events` — only populated for "patch object" mutations — is
  // never set here. Track the previous locale ourselves instead of reading mutation.events.
  let previousLocale = mainStore.locale;
  mainStore.$subscribe(async (mutation, state) => {
    if (mutation.storeId !== "main" || state.locale === previousLocale) return;
    previousLocale = state.locale;
    await ensureLocaleLoaded(state.locale);
    i18n.global.locale.value = state.locale;
  });

  return i18n;
}

export { createI18nInstance, ensureLocaleLoaded, preloadMessages, i18n };
