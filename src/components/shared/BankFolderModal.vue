<script setup lang="ts">
import { ref, watch } from 'vue';
import { FolderPlus, X } from 'lucide-vue-next';
import type { BankFolder } from '@/types/models';

const props = defineProps<{
  open: boolean;
  editingFolder?: BankFolder | null;
  parentFolderName?: string | null;
}>();

const emit = defineEmits<{
  close: [];
  save: [payload: { name: string; color: string }];
}>();

const COLOR_PRESETS = [
  '#2563EB',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#DC2626',
  '#0891B2',
];

const QUICK_NAMES = [
  '408 历年真题',
  '考研数学',
  '全真模拟卷',
  '考研英语',
  '错题专项',
];

const name = ref('');
const color = ref('#2563EB');

watch(
  () => [props.open, props.editingFolder] as const,
  () => {
    if (!props.open) return;
    if (props.editingFolder) {
      name.value = props.editingFolder.name;
      color.value = props.editingFolder.color || '#2563EB';
    } else {
      name.value = '';
      color.value = '#2563EB';
    }
  },
  { immediate: true },
);

function submit() {
  if (!name.value.trim()) return;
  emit('save', {
    name: name.value.trim(),
    color: color.value,
  });
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center p-4"
      style="background-color: var(--bg-overlay)"
      @click.self="emit('close')"
    >
      <div
        class="surface-card w-full max-w-md overflow-hidden"
        style="box-shadow: var(--shadow-lg)"
        data-testid="bank-folder-modal"
      >
        <div
          class="flex items-center justify-between border-b px-5 py-3.5"
          style="border-color: var(--border-subtle)"
        >
          <h2 class="flex items-center gap-2 text-base font-semibold" style="color: var(--text-primary)">
            <FolderPlus class="h-4 w-4" style="color: var(--accent)" />
            <span>{{ editingFolder ? '重命名文件夹' : '新建题库文件夹' }}</span>
          </h2>
          <button
            type="button"
            class="rounded-md p-1 opacity-70 hover:opacity-100"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <form class="space-y-4 p-5" @submit.prevent="submit">
          <div
            v-if="!editingFolder && parentFolderName !== undefined"
            class="rounded-lg border px-3 py-2 text-xs"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-muted)"
          >
            所属目录：<span class="font-medium" style="color: var(--text-primary)">{{ parentFolderName || '全部题库（根目录）' }}</span>
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
              文件夹名称 *
            </label>
            <input
              v-model="name"
              type="text"
              required
              data-testid="input-folder-name"
              placeholder="例如：408 历年真题、全真模拟卷"
              class="h-10 w-full rounded-lg border px-3 text-sm outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
                color: var(--text-primary);
              "
            />
          </div>

          <div v-if="!editingFolder" class="space-y-1.5">
            <div class="text-[11px]" style="color: var(--text-muted)">常用分类快捷填入：</div>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="preset in QUICK_NAMES"
                :key="preset"
                type="button"
                class="rounded-full border px-2.5 py-0.5 text-[11px] transition-colors"
                style="
                  background-color: var(--bg-canvas);
                  border-color: var(--border-subtle);
                  color: var(--text-secondary);
                "
                @click="name = preset"
              >
                + {{ preset }}
              </button>
            </div>
          </div>

          <div>
            <label class="mb-1.5 block text-xs font-medium" style="color: var(--text-secondary)">
              文件夹标识色
            </label>
            <div class="flex items-center gap-2.5">
              <button
                v-for="c in COLOR_PRESETS"
                :key="c"
                type="button"
                class="h-7 w-7 rounded-full border-2 transition-transform"
                :style="{
                  backgroundColor: c,
                  borderColor: color === c ? 'var(--text-primary)' : 'transparent',
                  transform: color === c ? 'scale(1.12)' : 'scale(1)',
                }"
                @click="color = c"
              />
            </div>
          </div>

          <div class="flex justify-end gap-2 pt-2">
            <button
              type="button"
              class="h-9 rounded-lg border px-4 text-sm font-medium"
              style="border-color: var(--border-strong); color: var(--text-secondary)"
              @click="emit('close')"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="btn-save-folder"
              class="h-9 rounded-lg px-5 text-sm font-medium text-white"
              style="background-color: var(--accent)"
            >
              {{ editingFolder ? '保存修改' : '创建文件夹' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </Teleport>
</template>
