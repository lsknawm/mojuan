<script setup lang="ts">
import { ref, watch } from 'vue';
import { Globe, Lock, X } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import type { BankVisibility, QuestionBank } from '@/types/models';

const props = defineProps<{
  open: boolean;
  editingBank?: QuestionBank | null;
}>();

const emit = defineEmits<{
  close: [];
  save: [
    payload: {
      name: string;
      category: string;
      description: string;
      color: string;
      visibility: BankVisibility;
    },
  ];
}>();

const authStore = useAuthStore();

const name = ref('');
const category = ref('综合');
const description = ref('');
const color = ref('#2563EB');
const visibility = ref<BankVisibility>('private');

const COLORS = ['#2563EB', '#10B981', '#F59E0B', '#64748B', '#0EA5E9', '#EC4899'];

watch(
  () => [props.open, props.editingBank] as const,
  () => {
    if (!props.open) return;
    if (props.editingBank) {
      name.value = props.editingBank.name;
      category.value = props.editingBank.category;
      description.value = props.editingBank.description;
      color.value = props.editingBank.color || '#2563EB';
      visibility.value = props.editingBank.visibility === 'public' ? 'public' : 'private';
    } else {
      name.value = '';
      category.value = '综合';
      description.value = '';
      color.value = '#2563EB';
      visibility.value = 'private';
    }
  },
  { immediate: true },
);

function handleSubmit() {
  if (!name.value.trim()) return;
  emit('save', {
    name: name.value.trim(),
    category: category.value.trim() || '综合',
    description: description.value.trim(),
    color: color.value,
    visibility: authStore.isAdmin ? visibility.value : 'private',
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
        class="surface-card w-full max-w-md p-6"
        style="box-shadow: var(--shadow-lg)"
        data-testid="bank-form-modal"
      >
        <div class="mb-4 flex items-center justify-between">
          <h2 class="text-base font-semibold" style="color: var(--text-primary)">
            {{ editingBank ? '编辑题库' : '新建题库' }}
          </h2>
          <button
            type="button"
            class="rounded-md p-1 opacity-70 hover:opacity-100"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <form class="space-y-4" @submit.prevent="handleSubmit">
          <div>
            <label class="mb-1.5 block text-xs font-medium" style="color: var(--text-secondary)">
              题库名称 *
            </label>
            <input
              v-model="name"
              data-testid="input-bank-name"
              type="text"
              required
              placeholder="例如：2026 考研数学高数核心题库"
              class="h-10 w-full rounded-lg border px-3 text-sm outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
                color: var(--text-primary);
              "
            />
          </div>

          <div>
            <label class="mb-1.5 block text-xs font-medium" style="color: var(--text-secondary)">
              学科分类
            </label>
            <input
              v-model="category"
              data-testid="input-bank-category"
              type="text"
              placeholder="如：高等数学 / 计算机 / 英语"
              class="h-10 w-full rounded-lg border px-3 text-sm outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
                color: var(--text-primary);
              "
            />
          </div>

          <div v-if="authStore.isAdmin">
            <label class="mb-1.5 block text-xs font-medium" style="color: var(--text-secondary)">
              可见范围（管理员选项）
            </label>
            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="bank-vis-private"
                class="flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-medium"
                :style="{
                  backgroundColor: visibility === 'private' ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                  borderColor: visibility === 'private' ? 'var(--accent-border)' : 'var(--border-strong)',
                  color: visibility === 'private' ? 'var(--accent)' : 'var(--text-secondary)',
                }"
                @click="visibility = 'private'"
              >
                <Lock class="h-3.5 w-3.5" />
                <span>个人私有题库</span>
              </button>
              <button
                type="button"
                data-testid="bank-vis-public"
                class="flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-medium"
                :style="{
                  backgroundColor: visibility === 'public' ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                  borderColor: visibility === 'public' ? 'var(--accent-border)' : 'var(--border-strong)',
                  color: visibility === 'public' ? 'var(--accent)' : 'var(--text-secondary)',
                }"
                @click="visibility = 'public'"
              >
                <Globe class="h-3.5 w-3.5" />
                <span>全员公共题库</span>
              </button>
            </div>
          </div>
          <div
            v-else
            class="flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px]"
            style="
              background-color: var(--bg-canvas);
              border-color: var(--border-subtle);
              color: var(--text-muted);
            "
          >
            <Lock class="h-3.5 w-3.5 shrink-0" style="color: var(--correct)" />
            <span>个人题库仅您本人可见与编辑，题目与刷题进度与其他用户完全隔离。</span>
          </div>

          <div>
            <label class="mb-1.5 block text-xs font-medium" style="color: var(--text-secondary)">
              题库简介
            </label>
            <textarea
              v-model="description"
              data-testid="input-bank-desc"
              rows="2"
              placeholder="可选：说明题库范围、来源或备考目标"
              class="w-full rounded-lg border p-2.5 text-sm outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
                color: var(--text-primary);
              "
            />
          </div>

          <div>
            <label class="mb-1.5 block text-xs font-medium" style="color: var(--text-secondary)">
              标识色点
            </label>
            <div class="flex items-center gap-2">
              <button
                v-for="c in COLORS"
                :key="c"
                type="button"
                class="h-6 w-6 rounded-full border-2 transition-transform"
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
              style="
                border-color: var(--border-strong);
                color: var(--text-secondary);
              "
              @click="emit('close')"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="btn-save-bank"
              class="h-9 rounded-lg px-4 text-sm font-medium text-white"
              style="background-color: var(--accent)"
            >
              保存
            </button>
          </div>
        </form>
      </div>
    </div>
  </Teleport>
</template>
