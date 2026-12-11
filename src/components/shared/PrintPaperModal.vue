<script setup lang="ts">
import { ref, watch } from 'vue';
import { Lock, Printer, X } from 'lucide-vue-next';
import {
  buildPrintablePaperHtml,
  printPaperInIframe,
  type PrintPaperItem,
} from '@/utils/printPaper';

const props = defineProps<{
  open: boolean;
  title: string;
  subtitle?: string;
  items: PrintPaperItem[];
  lockAnswers?: boolean;
}>();

const emit = defineEmits<{
  close: [];
}>();

const includeAnswers = ref(false);
const includeAnalysis = ref(true);
const answerPosition = ref<'appendix' | 'inline'>('appendix');
const shortAnswerLines = ref(5);
const printing = ref(false);

watch(
  () => [props.open, props.lockAnswers] as const,
  ([isOpen, locked]) => {
    if (!isOpen) return;
    includeAnswers.value = locked ? false : false;
    includeAnalysis.value = true;
    answerPosition.value = 'appendix';
    shortAnswerLines.value = 5;
  },
  { immediate: true },
);

function handlePrint() {
  if (props.items.length === 0 || printing.value) return;
  printing.value = true;
  try {
    const finalIncludeAnswers = props.lockAnswers ? false : includeAnswers.value;
    const html = buildPrintablePaperHtml({
      title: props.title || '墨卷打印试卷',
      subtitle: props.subtitle,
      items: props.items,
      includeAnswers: finalIncludeAnswers,
      includeAnalysis: finalIncludeAnswers && includeAnalysis.value,
      answerPosition: answerPosition.value,
      shortAnswerLines: shortAnswerLines.value,
    });
    printPaperInIframe(html);
    emit('close');
  } finally {
    window.setTimeout(() => {
      printing.value = false;
    }, 300);
  }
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
        data-testid="print-paper-modal"
      >
        <div
          class="flex items-center justify-between border-b px-5 py-3.5"
          style="border-color: var(--border-subtle)"
        >
          <div class="flex items-center gap-2">
            <Printer class="h-4 w-4" style="color: var(--accent)" />
            <h2 class="text-sm font-semibold" style="color: var(--text-primary)">
              打印 A4 试卷 / 导出 PDF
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

        <div class="space-y-4 p-5 text-xs">
          <div
            class="rounded-xl border p-3"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
          >
            <div class="font-semibold" style="color: var(--text-primary)">{{ title }}</div>
            <div class="tabular-nums mt-1 text-[11px]" style="color: var(--text-muted)">
              {{ subtitle ? `${subtitle} · ` : '' }}共 {{ items.length }} 道题（自动排版 KaTeX 公式与配图）
            </div>
          </div>

          <div v-if="lockAnswers" class="flex items-start gap-2 rounded-xl border p-3 text-[11px]" style="background-color: var(--mark-soft); border-color: var(--mark-border); color: var(--mark-text)">
            <Lock class="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>当前考试尚未交卷，已自动锁定为「纯题目练习卷」并隐藏全部答案与解析，交卷后可导出含解析版本。</span>
          </div>

          <div class="space-y-2">
            <div class="font-medium" style="color: var(--text-secondary)">打印模式</div>
            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="print-mode-pure"
                class="rounded-xl border p-2.5 text-left transition-colors"
                :style="{
                  backgroundColor: !includeAnswers || lockAnswers ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: !includeAnswers || lockAnswers ? 'var(--accent-border)' : 'var(--border-subtle)',
                }"
                @click="includeAnswers = false"
              >
                <div class="font-semibold" style="color: var(--text-primary)">纯题目练习卷</div>
                <div class="mt-0.5 text-[10px]" style="color: var(--text-muted)">
                  隐藏答案，简答题留答题横线
                </div>
              </button>
              <button
                type="button"
                data-testid="print-mode-with-answers"
                :disabled="lockAnswers"
                class="rounded-xl border p-2.5 text-left transition-colors disabled:opacity-45"
                :style="{
                  backgroundColor: includeAnswers && !lockAnswers ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: includeAnswers && !lockAnswers ? 'var(--accent-border)' : 'var(--border-subtle)',
                }"
                @click="includeAnswers = true"
              >
                <div class="font-semibold" style="color: var(--text-primary)">答案与解析卷</div>
                <div class="mt-0.5 text-[10px]" style="color: var(--text-muted)">
                  含参考答案，适合复盘打印
                </div>
              </button>
            </div>
          </div>

          <div v-if="includeAnswers && !lockAnswers" class="space-y-2.5 rounded-xl border p-3" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
            <label class="flex cursor-pointer items-center justify-between">
              <span style="color: var(--text-secondary)">同时附带详细解析</span>
              <input v-model="includeAnalysis" type="checkbox" class="accent-[var(--accent)]" />
            </label>

            <div class="space-y-1.5">
              <div style="color: var(--text-secondary)">答案排布位置</div>
              <div class="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  class="rounded-lg border px-2.5 py-1.5 text-[11px] font-medium"
                  :style="{
                    backgroundColor: answerPosition === 'appendix' ? 'var(--accent-soft)' : 'var(--bg-surface)',
                    borderColor: answerPosition === 'appendix' ? 'var(--accent-border)' : 'var(--border-subtle)',
                    color: answerPosition === 'appendix' ? 'var(--accent)' : 'var(--text-secondary)',
                  }"
                  @click="answerPosition = 'appendix'"
                >
                  卷尾统一附答案
                </button>
                <button
                  type="button"
                  class="rounded-lg border px-2.5 py-1.5 text-[11px] font-medium"
                  :style="{
                    backgroundColor: answerPosition === 'inline' ? 'var(--accent-soft)' : 'var(--bg-surface)',
                    borderColor: answerPosition === 'inline' ? 'var(--accent-border)' : 'var(--border-subtle)',
                    color: answerPosition === 'inline' ? 'var(--accent)' : 'var(--text-secondary)',
                  }"
                  @click="answerPosition = 'inline'"
                >
                  每题紧跟答案解析
                </button>
              </div>
            </div>
          </div>

          <div v-if="!includeAnswers || lockAnswers" class="flex items-center justify-between rounded-xl border px-3 py-2.5" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
            <span style="color: var(--text-secondary)">解答/计算题预留横线行数</span>
            <div class="flex items-center gap-1">
              <button
                v-for="lines in [3, 5, 8]"
                :key="lines"
                type="button"
                class="tabular-nums rounded-md border px-2 py-0.5 text-[11px] font-medium"
                :style="{
                  backgroundColor: shortAnswerLines === lines ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: shortAnswerLines === lines ? 'var(--accent-border)' : 'var(--border-subtle)',
                  color: shortAnswerLines === lines ? 'var(--accent)' : 'var(--text-secondary)',
                }"
                @click="shortAnswerLines = lines"
              >
                {{ lines }} 行
              </button>
            </div>
          </div>
        </div>

        <div
          class="flex items-center justify-end gap-2 border-t px-5 py-3"
          style="border-color: var(--border-subtle)"
        >
          <button
            type="button"
            class="h-8 rounded-lg border px-3.5 text-xs font-medium"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="btn-confirm-print-paper"
            :disabled="items.length === 0 || printing"
            class="inline-flex h-8 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white disabled:opacity-45"
            style="background-color: var(--accent)"
            @click="handlePrint"
          >
            <Printer class="h-3.5 w-3.5" />
            <span>{{ printing ? '排版中...' : '打开打印 / 另存 PDF' }}</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
