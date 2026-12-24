import { getCurrentInstance, inject, provide, toRaw } from "vue";

/**
 * Headless UI re-sorts every registered option by DOM position each time one option mounts or unmounts, so opening a
 * long list costs n² DOM comparisons. Options mount in DOM order, so appending is enough; Headless UI still sorts the
 * list on every move of the active option. If its internals change, this does nothing and only the speed is lost.
 */
export default {
  name: "ListboxRegistry",
  setup(_, { slots }) {
    const { provides } = getCurrentInstance().parent;
    const key = findListboxKey(provides);
    const listbox = key && inject(key, null);

    if (listbox?.registerOption && listbox.unregisterOption && Array.isArray(listbox.options?.value)) {
      const { options, activeOptionIndex, activationTrigger } = listbox;

      provide(key, {
        ...listbox,
        registerOption(id, dataRef) {
          options.value.push({ id, dataRef });
        },
        unregisterOption(id) {
          const registered = toRaw(options.value);
          const index = registered.findIndex((option) => option.id === id);
          if (index === -1) return;
          options.value = registered.filter((_, i) => i !== index);
          if (activeOptionIndex.value === index) activeOptionIndex.value = null;
          else if (activeOptionIndex.value > index) activeOptionIndex.value--;
          activationTrigger.value = 1;
        },
      });
    }

    return () => slots.default?.();
  },
};

function findListboxKey(provides) {
  for (let level = provides; level; level = Object.getPrototypeOf(level)) {
    const key = Object.getOwnPropertySymbols(level).find((symbol) => symbol.description === "ListboxContext");
    if (key) return key;
  }
  return null;
}
