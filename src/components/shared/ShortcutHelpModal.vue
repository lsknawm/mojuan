<script setup lang="ts">
import { Keyboard, X } from 'lucide-vue-next';

defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
}>();

const shortcuts = [
  { keys: ['1~9', 'A~G'], desc: '选择 A ~ I 选项（同时支持复合题当前激活小题）' },
  { keys: ['[', ']'], desc: '复合题 / 材料阅读题切换上 / 下一小题' },
  { keys: ['Enter'], desc: '多选/填空/匹配/排序/复合题提交，或已判分切下一题' },
  { keys: ['←', '→'], desc: '切换上一题 / 下一题' },
  { keys: ['Space'], desc: '展开或收起当前题目解析' },
  { keys: ['S'], desc: '收藏 / 取消收藏当前题' },
  { keys: ['M'], desc: '标疑 / 取消标疑当前题' },
  { keys: ['?'], desc: '打开或关闭键盘快捷键列表' },
  { keys: ['Esc'], desc: '关闭弹窗、图片预览或关联对比栏' },
];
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
        data-testid="shortcut-help-modal"
      >
        <div class="mb-4 flex items-center justify-between">
          <div class="flex items-center gap-2">
            <Keyboard class="h-4 w-4" style="color: var(--accent)" />
            <h2 class="text-base font-semibold" style="color: var(--text-primary)">
              PC 键盘快捷键一览
            </h2>
          </div>
          <button
            type="button"
            class="rounded-md p-1 opacity-70 hover:opacity-100"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="divide-y" style="border-color: var(--border-subtle)">
          <div
            v-for="item in shortcuts"
            :key="item.desc"
            class="flex items-center justify-between gap-3 py-2.5 text-xs"
            style="border-color: var(--border-subtle)"
          >
            <span style="color: var(--text-secondary)">{{ item.desc }}</span>
            <div class="flex shrink-0 items-center gap-1">
              <kbd v-for="k in item.keys" :key="k" class="kbd-chip">{{ k }}</kbd>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
