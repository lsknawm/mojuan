<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { Check, ChevronDown, Search, X } from 'lucide-vue-next';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import type { SelectOption } from '@/utils/selectOptions';

type SelectValue = string | number;

const props = withDefaults(
  defineProps<{
    modelValue: SelectValue;
    options: SelectOption<SelectValue>[];
    placeholder?: string;
    title?: string;
    size?: 'xs' | 'sm' | 'md';
    searchable?: boolean | 'auto';
    searchPlaceholder?: string;
    minWidth?: string;
    align?: 'left' | 'right';
    surface?: 'surface' | 'canvas';
    fullWidth?: boolean;
    disabled?: boolean;
    testId?: string;
    triggerClass?: string;
  }>(),
  {
    placeholder: '请选择',
    title: '请选择',
    size: 'md',
    searchable: 'auto',
    searchPlaceholder: '搜索选项...',
    minWidth: '180px',
    align: 'left',
    surface: 'surface',
    fullWidth: false,
    disabled: false,
    testId: undefined,
    triggerClass: '',
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: SelectValue];
  change: [value: SelectValue];
}>();

const { useMobileInterface } = useDeviceLayout();

const open = ref(false);
const keyword = ref('');
const activeIndex = ref(-1);
const triggerRef = ref<HTMLButtonElement | null>(null);
const popoverRef = ref<HTMLDivElement | null>(null);
const searchInputRef = ref<HTMLInputElement | null>(null);

const popoverStyle = ref<Record<string, string>>({});

const selectedOption = computed(() =>
  props.options.find((opt) => opt.value === props.modelValue),
);

const isSearchable = computed(() => {
  if (props.searchable === true) return true;
  if (props.searchable === false) return false;
  return props.options.length >= 8;
});

const filteredOptions = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  if (!kw) return props.options;
  return props.options.filter((opt) => {
    const labelMatch = opt.label.toLowerCase().includes(kw);
    const groupMatch = opt.group ? opt.group.toLowerCase().includes(kw) : false;
    const descMatch = opt.description ? opt.description.toLowerCase().includes(kw) : false;
    return labelMatch || groupMatch || descMatch;
  });
});

interface RenderedRow {
  option: SelectOption<SelectValue>;
  groupHeader?: string;
  flatIndex: number;
}

const renderedRows = computed<RenderedRow[]>(() => {
  let prevGroup: string | undefined;
  return filteredOptions.value.map((option, idx) => {
    let groupHeader: string | undefined;
    if (option.group && option.group !== prevGroup) {
      groupHeader = option.group;
      prevGroup = option.group;
    } else if (!option.group) {
      prevGroup = undefined;
    }
    return {
      option,
      groupHeader,
      flatIndex: idx,
    };
  });
});

const sizeClass = computed(() => {
  if (props.size === 'xs') return 'h-7 px-2 text-xs gap-1';
  if (props.size === 'sm') return 'h-8 px-2.5 text-xs gap-1.5';
  return 'h-9 px-3 text-xs sm:text-[13px] gap-2';
});

const triggerBgVar = computed(() =>
  props.surface === 'canvas' ? 'var(--bg-canvas)' : 'var(--bg-surface)',
);

function parseMinWidthPx(): number {
  const parsed = Number.parseInt(props.minWidth, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 180;
}

function updatePopoverPosition() {
  if (!open.value || useMobileInterface.value || !triggerRef.value) return;
  const rect = triggerRef.value.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxAllowedWidth = Math.min(360, Math.max(160, vw - 16));
  const desiredWidth = Math.max(rect.width, parseMinWidthPx());
  const width = Math.min(desiredWidth, maxAllowedWidth);

  let left = props.align === 'right' ? rect.right - width : rect.left;
  left = Math.max(8, Math.min(left, vw - width - 8));

  const searchHeight = isSearchable.value ? 48 : 8;
  const estimatedListHeight = Math.min(280, Math.max(48, filteredOptions.value.length * 36 + 16));
  const estimatedTotalHeight = searchHeight + estimatedListHeight;

  const spaceBelow = vh - rect.bottom - 10;
  const spaceAbove = rect.top - 10;
  const openUpward = spaceBelow < Math.min(320, estimatedTotalHeight) && spaceAbove > spaceBelow;

  if (openUpward) {
    const maxList = Math.max(120, Math.min(280, spaceAbove - searchHeight - 12));
    popoverStyle.value = {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      bottom: `${Math.round(vh - rect.top + 6)}px`,
      width: `${Math.round(width)}px`,
      maxHeight: `${Math.round(maxList + searchHeight + 12)}px`,
      zIndex: '80',
    };
  } else {
    const maxList = Math.max(120, Math.min(280, spaceBelow - searchHeight - 12));
    popoverStyle.value = {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      top: `${Math.round(rect.bottom + 6)}px`,
      width: `${Math.round(width)}px`,
      maxHeight: `${Math.round(maxList + searchHeight + 12)}px`,
      zIndex: '80',
    };
  }
}

function syncInitialActiveIndex() {
  const selectedIdx = filteredOptions.value.findIndex(
    (opt) => !opt.disabled && opt.value === props.modelValue,
  );
  if (selectedIdx >= 0) {
    activeIndex.value = selectedIdx;
  } else {
    activeIndex.value = filteredOptions.value.findIndex((opt) => !opt.disabled);
  }
}

function openDropdown() {
  if (props.disabled) return;
  keyword.value = '';
  open.value = true;
  syncInitialActiveIndex();
  nextTick(() => {
    updatePopoverPosition();
    if (!useMobileInterface.value && isSearchable.value) {
      searchInputRef.value?.focus();
    }
  });
}

function closeDropdown() {
  open.value = false;
  keyword.value = '';
  activeIndex.value = -1;
}

function toggleDropdown() {
  if (open.value) closeDropdown();
  else openDropdown();
}

function selectOption(opt: SelectOption<SelectValue>) {
  if (opt.disabled) return;
  emit('update:modelValue', opt.value);
  emit('change', opt.value);
  closeDropdown();
  nextTick(() => {
    triggerRef.value?.focus();
  });
}

function moveActive(step: 1 | -1) {
  const list = filteredOptions.value;
  if (list.length === 0) return;
  const enabledCount = list.filter((o) => !o.disabled).length;
  if (enabledCount === 0) return;

  let idx = activeIndex.value;
  for (let i = 0; i < list.length; i++) {
    if (idx < 0) idx = step > 0 ? 0 : list.length - 1;
    else idx = (idx + step + list.length) % list.length;
    if (!list[idx].disabled) {
      activeIndex.value = idx;
      const rowEl = popoverRef.value?.querySelector<HTMLElement>(
        `[data-option-idx="${idx}"]`,
      );
      rowEl?.scrollIntoView({ block: 'nearest' });
      return;
    }
  }
}

function handlePointerDownOutside(e: PointerEvent) {
  if (!open.value || useMobileInterface.value) return;
  const target = e.target as Node | null;
  if (!target) return;
  if (triggerRef.value?.contains(target) || popoverRef.value?.contains(target)) {
    return;
  }
  closeDropdown();
}

function handleWindowKeyDown(e: KeyboardEvent) {
  if (!open.value) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeDropdown();
    nextTick(() => triggerRef.value?.focus());
    return;
  }
  if (useMobileInterface.value) return;

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    e.stopPropagation();
    moveActive(1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    e.stopPropagation();
    moveActive(-1);
  } else if (e.key === 'Enter') {
    const opt = filteredOptions.value[activeIndex.value];
    if (opt && !opt.disabled) {
      e.preventDefault();
      e.stopPropagation();
      selectOption(opt);
    }
  }
}

function handleWindowResize() {
  if (open.value && !useMobileInterface.value) {
    updatePopoverPosition();
  }
}

watch(filteredOptions, () => {
  if (!open.value) return;
  syncInitialActiveIndex();
  nextTick(updatePopoverPosition);
});

onMounted(() => {
  window.addEventListener('pointerdown', handlePointerDownOutside, true);
  window.addEventListener('keydown', handleWindowKeyDown, true);
  window.addEventListener('resize', handleWindowResize, { passive: true });
});

onUnmounted(() => {
  window.removeEventListener('pointerdown', handlePointerDownOutside, true);
  window.removeEventListener('keydown', handleWindowKeyDown, true);
  window.removeEventListener('resize', handleWindowResize);
});
</script>

<template>
  <div :class="['relative inline-flex', fullWidth ? 'w-full' : 'max-w-full']">
    <button
      ref="triggerRef"
      type="button"
      role="combobox"
      :aria-expanded="open"
      aria-haspopup="listbox"
      :disabled="disabled"
      :data-testid="testId"
      :class="[
        'inline-flex items-center justify-between rounded-lg border font-medium transition-all outline-none disabled:cursor-not-allowed disabled:opacity-50',
        sizeClass,
        fullWidth ? 'w-full' : '',
        triggerClass,
      ]"
      :style="{
        backgroundColor: triggerBgVar,
        borderColor: open ? 'var(--accent)' : 'var(--border-strong)',
        color: selectedOption ? 'var(--text-primary)' : 'var(--text-muted)',
        boxShadow: open ? '0 0 0 3px var(--accent-soft)' : 'var(--shadow-xs)',
      }"
      @click="toggleDropdown"
    >
      <span class="flex min-w-0 flex-1 items-center gap-1.5 text-left">
        <span class="truncate">{{ selectedOption?.label || placeholder }}</span>
        <span
          v-if="size !== 'xs' && selectedOption?.badge !== undefined"
          class="tabular-nums shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
          style="background-color: var(--bg-subtle); color: var(--text-muted)"
        >
          {{ selectedOption.badge }}
        </span>
      </span>
      <ChevronDown
        class="h-3.5 w-3.5 shrink-0 transition-transform duration-150"
        :style="{
          color: open ? 'var(--accent)' : 'var(--text-faint)',
          transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
        }"
      />
    </button>

    <!-- PC Popover -->
    <Teleport to="body">
      <div
        v-if="open && !useMobileInterface"
        ref="popoverRef"
        role="listbox"
        class="flex flex-col overflow-hidden rounded-xl border"
        :style="{
          ...popoverStyle,
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-lg)',
        }"
      >
        <div
          v-if="isSearchable"
          class="border-b p-2"
          style="border-color: var(--border-subtle)"
        >
          <div class="relative">
            <Search
              class="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5"
              style="color: var(--text-faint)"
            />
            <input
              ref="searchInputRef"
              v-model="keyword"
              type="text"
              :placeholder="searchPlaceholder"
              class="h-7.5 w-full rounded-lg border pr-2.5 pl-8 text-xs outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-subtle);
                color: var(--text-primary);
              "
            />
          </div>
        </div>

        <div class="flex-1 overflow-y-auto p-1.5">
          <template v-if="renderedRows.length > 0">
            <div v-for="row in renderedRows" :key="String(row.option.value)">
              <div
                v-if="row.groupHeader"
                class="px-2.5 pt-2 pb-1 text-[11px] font-medium tracking-wide"
                style="color: var(--text-faint)"
              >
                {{ row.groupHeader }}
              </div>

              <button
                type="button"
                role="option"
                data-testid="select-option"
                :data-option-idx="row.flatIndex"
                :aria-selected="row.option.value === modelValue"
                :disabled="row.option.disabled"
                class="flex min-h-[34px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors disabled:opacity-45"
                :style="{
                  backgroundColor:
                    row.option.value === modelValue
                      ? 'var(--accent-soft)'
                      : activeIndex === row.flatIndex
                        ? 'var(--bg-hover)'
                        : 'transparent',
                  color:
                    row.option.value === modelValue ? 'var(--accent)' : 'var(--text-primary)',
                  fontWeight: row.option.value === modelValue ? '500' : '400',
                }"
                @mouseenter="activeIndex = row.flatIndex"
                @click="selectOption(row.option)"
              >
                <div class="min-w-0 flex-1">
                  <div class="truncate">{{ row.option.label }}</div>
                  <div
                    v-if="row.option.description"
                    class="truncate text-[11px]"
                    style="color: var(--text-muted)"
                  >
                    {{ row.option.description }}
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-1.5">
                  <span
                    v-if="row.option.badge !== undefined"
                    class="tabular-nums rounded px-1.5 py-0.5 text-[10px] font-medium"
                    style="background-color: var(--bg-subtle); color: var(--text-muted)"
                  >
                    {{ row.option.badge }}
                  </span>
                  <Check
                    v-if="row.option.value === modelValue"
                    class="h-3.5 w-3.5 shrink-0"
                    style="color: var(--accent)"
                  />
                </div>
              </button>
            </div>
          </template>

          <div v-else class="py-6 text-center text-xs" style="color: var(--text-faint)">
            无匹配选项
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Mobile Bottom Sheet -->
    <Teleport to="body">
      <div
        v-if="open && useMobileInterface"
        class="fixed inset-0 z-[80] flex flex-col justify-end"
        style="background-color: var(--bg-overlay)"
        @click.self="closeDropdown"
      >
        <div
          role="listbox"
          class="safe-pb flex max-h-[82dvh] w-full flex-col rounded-t-2xl border-t md:mx-auto md:mb-6 md:max-w-2xl md:rounded-2xl md:border"
          style="
            background-color: var(--bg-surface);
            border-color: var(--border-subtle);
            box-shadow: var(--shadow-lg);
          "
        >
          <div class="flex justify-center pt-2.5 pb-1">
            <div class="h-1 w-10 rounded-full" style="background-color: var(--border-strong)" />
          </div>

          <div
            class="flex items-center justify-between border-b px-4 py-2.5"
            style="border-color: var(--border-subtle)"
          >
            <h3 class="text-sm font-semibold" style="color: var(--text-primary)">
              {{ title }}
            </h3>
            <button
              type="button"
              class="flex h-8 w-8 items-center justify-center rounded-lg"
              style="color: var(--text-muted)"
              aria-label="关闭选择"
              @click="closeDropdown"
            >
              <X class="h-4 w-4" />
            </button>
          </div>

          <div
            v-if="isSearchable"
            class="border-b px-4 py-2.5"
            style="border-color: var(--border-subtle)"
          >
            <div class="relative">
              <Search
                class="pointer-events-none absolute top-2.5 left-3 h-4 w-4"
                style="color: var(--text-faint)"
              />
              <input
                v-model="keyword"
                type="text"
                :placeholder="searchPlaceholder"
                class="h-9 w-full rounded-lg border pr-3 pl-9 text-xs outline-none"
                style="
                  background-color: var(--bg-canvas);
                  border-color: var(--border-strong);
                  color: var(--text-primary);
                "
              />
            </div>
          </div>

          <div class="max-h-[65dvh] flex-1 overflow-y-auto p-2.5">
            <template v-if="renderedRows.length > 0">
              <div v-for="row in renderedRows" :key="String(row.option.value)">
                <div
                  v-if="row.groupHeader"
                  class="px-3 pt-2.5 pb-1 text-[11px] font-medium"
                  style="color: var(--text-faint)"
                >
                  {{ row.groupHeader }}
                </div>

                <button
                  type="button"
                  role="option"
                  data-testid="select-option"
                  :aria-selected="row.option.value === modelValue"
                  :disabled="row.option.disabled"
                  class="flex min-h-[46px] w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors disabled:opacity-45"
                  :style="{
                    backgroundColor:
                      row.option.value === modelValue ? 'var(--accent-soft)' : 'transparent',
                    color:
                      row.option.value === modelValue ? 'var(--accent)' : 'var(--text-primary)',
                    fontWeight: row.option.value === modelValue ? '500' : '400',
                  }"
                  @click="selectOption(row.option)"
                >
                  <div class="min-w-0 flex-1">
                    <div class="truncate">{{ row.option.label }}</div>
                    <div
                      v-if="row.option.description"
                      class="truncate text-xs"
                      style="color: var(--text-muted)"
                    >
                      {{ row.option.description }}
                    </div>
                  </div>
                  <div class="flex shrink-0 items-center gap-2">
                    <span
                      v-if="row.option.badge !== undefined"
                      class="tabular-nums rounded-md px-2 py-0.5 text-xs font-medium"
                      style="background-color: var(--bg-subtle); color: var(--text-muted)"
                    >
                      {{ row.option.badge }}
                    </span>
                    <Check
                      v-if="row.option.value === modelValue"
                      class="h-4 w-4 shrink-0"
                      style="color: var(--accent)"
                    />
                  </div>
                </button>
              </div>
            </template>

            <div v-else class="py-8 text-center text-xs" style="color: var(--text-faint)">
              无匹配选项
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
