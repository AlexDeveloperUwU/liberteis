<script setup>
import { nextTick, onBeforeUnmount, useId, useTemplateRef, watch } from "vue";
import { X } from "@lucide/vue";
import DsButton from "../core/DsButton.vue";

const props = defineProps({
  open: { type: Boolean, default: true },
  title: { type: String, default: null },
  width: { type: String, default: "md", validator: (v) => ["sm", "md", "lg", "xl", "2xl"].includes(v) },
  actions: { type: Array, default: () => [] }, // { label, type, onClick }
  inline: { type: Boolean, default: false },
});
const emit = defineEmits(["close"]);

const widthClass = { sm: "max-w-sm", md: "max-w-md", lg: "max-w-lg", xl: "max-w-xl", "2xl": "max-w-2xl" };
const actionVariant = { default: "neutral", primary: "primary", danger: "danger", secondary: "successSoft" };

const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex='0']";
const titleId = useId();
const panel = useTemplateRef("panel");
let previousFocus = null;

const onKeydown = (event) => {
  // With several dialogs open, only the one on top reacts.
  if (event.defaultPrevented || [...document.querySelectorAll("[aria-modal='true']")].at(-1) !== panel.value) return;

  if (event.key === "Escape") {
    emit("close");
  } else if (event.key === "Tab") {
    const items = [...panel.value.querySelectorAll(FOCUSABLE)];
    const inside = panel.value.contains(document.activeElement) && document.activeElement !== panel.value;
    const edge = event.shiftKey ? items[0] : items.at(-1);
    if (!items.length || (inside && document.activeElement !== edge)) return;
    event.preventDefault();
    (event.shiftKey ? items.at(-1) : items[0]).focus();
  }
};

const deactivate = () => {
  document.removeEventListener("keydown", onKeydown);
  previousFocus?.focus?.({ preventScroll: true });
  previousFocus = null;
};

watch(
  () => props.open && !props.inline,
  async (active) => {
    if (!active) return deactivate();
    previousFocus = document.activeElement;
    document.addEventListener("keydown", onKeydown);
    await nextTick();
    panel.value?.focus({ preventScroll: true });
  },
  { immediate: true },
);
onBeforeUnmount(deactivate);
</script>

<template>
  <transition
    enter-active-class="transition-opacity duration-200 ease-out"
    enter-from-class="opacity-0"
    leave-active-class="transition-opacity duration-150 ease-in"
    leave-to-class="opacity-0">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center p-4"
      :class="inline ? '' : 'bg-black/70'"
      @click.self="!inline && emit('close')">
      <transition
        enter-active-class="transition duration-200 ease-out"
        enter-from-class="opacity-0 scale-95"
        leave-active-class="transition duration-150 ease-in"
        leave-to-class="opacity-0 scale-95">
        <div
          v-if="open"
          ref="panel"
          role="dialog"
          :aria-modal="inline ? undefined : 'true'"
          :aria-labelledby="title ? titleId : undefined"
          tabindex="-1"
          class="w-full bg-background-100 border-[1.5px] border-background-300 rounded-lg shadow-xl outline-none"
          :class="widthClass[width]">
          <header
            v-if="title"
            class="flex items-center justify-between px-6 py-4 border-b-[1.5px] border-background-300">
            <h2 :id="titleId" class="font-display font-bold text-xl text-text-heading">{{ title }}</h2>
            <button
              type="button"
              :aria-label="$t('components.modals.common.close')"
              @click="emit('close')"
              class="text-text-500 hover:text-text-800">
              <X class="w-5 h-5" />
            </button>
          </header>
          <div class="p-6">
            <slot />
          </div>
          <footer
            v-if="actions.length"
            class="flex items-center justify-end gap-2 px-6 py-4 border-t-[1.5px] border-background-300">
            <DsButton
              v-for="(action, i) in actions"
              :key="i"
              :variant="actionVariant[action.type ?? 'default']"
              @click="action.onClick && action.onClick()">
              {{ action.label }}
            </DsButton>
          </footer>
        </div>
      </transition>
    </div>
  </transition>
</template>
