<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { AlertTriangle, FileJson, Sparkles, Trash2, Upload, X } from 'lucide-vue-next';
import RichContent from './RichContent.vue';
import AppSelect from './AppSelect.vue';
import { buildBankSelectOptions, type SelectOption } from '@/utils/selectOptions';
import type { ParsedQuestionDraft, QuestionBank, QuestionType } from '@/types/models';
import { parsePlainTextQuestions } from '@/utils/textParser';
import { parseBackupOrBankJson } from '@/utils/backup';
import { dbRepo } from '@/db/repository';
import { bootstrapApp } from '@/stores/bootstrap';
import { useBanksStore } from '@/stores/banks';
import { useQuestionsStore } from '@/stores/questions';
import { useToast } from '@/composables/useToast';

const props = defineProps<{
  open: boolean;
  defaultBankId?: string;
}>();

const emit = defineEmits<{
  close: [];
  imported: [count: number];
}>();

const banksStore = useBanksStore();
const questionsStore = useQuestionsStore();
const toast = useToast();

const activeTab = ref<'text' | 'json'>('text');
const targetBankId = ref('');
const quickBankName = ref('我的刷题笔记库');
const creatingQuickBank = ref(false);
const rawText = ref('');
const drafts = ref<ParsedQuestionDraft[]>([]);
const parseWarnings = ref<string[]>([]);
const editingIndex = ref<number | null>(null);

const jsonText = ref('');
const jsonError = ref('');

watch(
  () => props.open,
  (val) => {
    if (!val) return;
    const defBank = props.defaultBankId
      ? banksStore.bankMap.get(props.defaultBankId)
      : undefined;
    targetBankId.value =
      defBank && banksStore.canEditBank(defBank)
        ? defBank.id
        : banksStore.editableBanks[0]?.id || '';
    rawText.value = '';
    drafts.value = [];
    parseWarnings.value = [];
    editingIndex.value = null;
    jsonText.value = '';
    jsonError.value = '';
  },
  { immediate: true },
);

async function handleCreateQuickBank() {
  const name = quickBankName.value.trim() || '我的个人题库';
  creatingQuickBank.value = true;
  try {
    const bank = await banksStore.createBank({
      name,
      category: '个人',
      visibility: 'private',
    });
    targetBankId.value = bank.id;
    toast.success(`已新建个人题库「${bank.name}」`);
  } finally {
    creatingQuickBank.value = false;
  }
}

const SAMPLE_TEXT = `1. 已知极限 $\\lim_{x \\to 0} \\frac{\\ln(1+2x)}{x}$ 的值为（ ）
A. $1$
B. $2$
C. $\\frac{1}{2}$
D. $0$
答案：B
解析：利用等价无穷小 $\\ln(1+2x) \\sim 2x$（$x \\to 0$），故极限值为 $2$。
标签：高等数学/极限与连续/等价无穷小

2. 【多选】下列关于时间复杂度的说法中正确的有（ ）
A. 归并排序最坏时间复杂度为 $O(n \\log n)$
B. 哈希表平均查找时间复杂度为 $O(1)$
C. 冒泡排序在最坏情况下为 $O(n)$
D. 二分查找要求线性表有序且支持随机访问
答案：ABD
解析：冒泡排序最坏情况为 $O(n^2)$，因此 C 错误。
标签：计算机/算法/时间复杂度`;

function runParse() {
  const res = parsePlainTextQuestions(rawText.value);
  drafts.value = res.questions;
  parseWarnings.value = res.warnings;
  editingIndex.value = null;
}

function loadSample() {
  rawText.value = SAMPLE_TEXT;
  runParse();
}

function removeDraft(idx: number) {
  drafts.value.splice(idx, 1);
  if (editingIndex.value === idx) editingIndex.value = null;
}

function updateDraftAnswer(draft: ParsedQuestionDraft, value: string) {
  if (draft.type === 'multiple') {
    draft.answer = value
      .toUpperCase()
      .match(/[A-F]/g) ?? [];
  } else if (draft.type === 'fill') {
    draft.answer = value
      .split(/\s*[|｜;；]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    draft.answer = value;
  }
}

function formatDraftAnswer(draft: ParsedQuestionDraft): string {
  return Array.isArray(draft.answer) ? draft.answer.join(', ') : String(draft.answer);
}

async function confirmTextImport() {
  if (!targetBankId.value) {
    toast.warning('请先创建或选择一个可编辑的个人题库');
    return;
  }
  if (drafts.value.length === 0) {
    runParse();
  }
  if (drafts.value.length === 0) {
    toast.warning('暂无可导入的有效题目');
    return;
  }
  const added = await questionsStore.addDraftQuestions(targetBankId.value, drafts.value);
  toast.success(`成功导入 ${added.length} 道题目`);
  emit('imported', added.length);
  emit('close');
}

async function handleJsonFilePick(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  jsonText.value = await file.text();
  jsonError.value = '';
  input.value = '';
}

async function confirmJsonImport() {
  jsonError.value = '';
  try {
    const bundle = parseBackupOrBankJson(jsonText.value);
    if (bundle.banks.length === 0 && bundle.questions.length === 0) {
      throw new Error('JSON 中不包含有效题库或题目');
    }
    await dbRepo.importBundle(bundle, 'merge');
    await bootstrapApp(false);
    // Refresh reactive state manually
    const fresh = await dbRepo.loadAllState();
    banksStore.hydrate(fresh.banks);
    questionsStore.hydrate({
      questions: fresh.questions,
      progress: fresh.progress,
      relations: fresh.relations,
    });
    toast.success(`成功导入 ${bundle.banks.length} 个题库、${bundle.questions.length} 道题目`);
    emit('imported', bundle.questions.length);
    emit('close');
  } catch (err) {
    jsonError.value = err instanceof Error ? err.message : 'JSON 解析失败';
  }
}

const banksList = computed<QuestionBank[]>(() => banksStore.editableBanks);
const targetBankOptions = computed(() => buildBankSelectOptions(banksList.value));
const draftTypeOptions: SelectOption<QuestionType>[] = [
  { value: 'single', label: '单选' },
  { value: 'multiple', label: '多选' },
  { value: 'judge', label: '判断' },
  { value: 'fill', label: '填空' },
  { value: 'short', label: '简答' },
];
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
      style="background-color: var(--bg-overlay)"
      @click.self="emit('close')"
    >
      <div
        class="surface-card flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden"
        style="box-shadow: var(--shadow-lg)"
        data-testid="smart-import-modal"
      >
        <!-- Header -->
        <div
          class="flex items-center justify-between border-b px-5 py-3.5"
          style="border-color: var(--border-subtle)"
        >
          <div class="flex items-center gap-3">
            <h2 class="text-base font-semibold" style="color: var(--text-primary)">
              导入题目
            </h2>
            <div
              class="inline-flex rounded-lg p-0.5 text-xs"
              style="background-color: var(--bg-subtle)"
            >
              <button
                type="button"
                class="rounded-md px-3 py-1 font-medium transition-colors"
                :style="{
                  backgroundColor: activeTab === 'text' ? 'var(--bg-surface)' : 'transparent',
                  color: activeTab === 'text' ? 'var(--text-primary)' : 'var(--text-muted)',
                }"
                @click="activeTab = 'text'"
              >
                纯文本智能解析
              </button>
              <button
                type="button"
                class="rounded-md px-3 py-1 font-medium transition-colors"
                :style="{
                  backgroundColor: activeTab === 'json' ? 'var(--bg-surface)' : 'transparent',
                  color: activeTab === 'json' ? 'var(--text-primary)' : 'var(--text-muted)',
                }"
                @click="activeTab = 'json'"
              >
                JSON 文件导入
              </button>
            </div>
          </div>

          <button
            type="button"
            class="rounded-md p-1 opacity-70 hover:opacity-100"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Body -->
        <div class="flex-1 overflow-y-auto p-5">
          <!-- Tab 1: Smart Plain Text Import -->
          <div v-if="activeTab === 'text'" class="space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div v-if="banksList.length > 0" class="flex items-center gap-2">
                <label class="text-xs font-medium" style="color: var(--text-secondary)">
                  导入至题库：
                </label>
                <AppSelect
                  v-model="targetBankId"
                  :options="targetBankOptions"
                  surface="canvas"
                  min-width="260px"
                  title="选择导入目标题库"
                  test-id="select-import-bank"
                />
              </div>
              <div v-else class="flex flex-wrap items-center gap-2">
                <span class="text-xs font-medium" style="color: var(--text-secondary)">
                  您暂无个人可编辑题库，先快速创建一个：
                </span>
                <input
                  v-model="quickBankName"
                  data-testid="input-quick-import-bank"
                  type="text"
                  placeholder="输入个人题库名称"
                  class="h-8 w-44 rounded-lg border px-2.5 text-xs outline-none"
                  style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
                />
                <button
                  type="button"
                  data-testid="btn-quick-create-bank"
                  :disabled="creatingQuickBank"
                  class="h-8 rounded-lg px-3 text-xs font-medium text-white disabled:opacity-50"
                  style="background-color: var(--accent)"
                  @click="handleCreateQuickBank"
                >
                  {{ creatingQuickBank ? '创建中...' : '创建并选中' }}
                </button>
              </div>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="h-8 rounded-lg border px-3 text-xs font-medium"
                  style="
                    border-color: var(--border-strong);
                    color: var(--text-secondary);
                  "
                  @click="loadSample"
                >
                  填充示例文本
                </button>
                <button
                  type="button"
                  data-testid="btn-parse-text"
                  class="inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium text-white"
                  style="background-color: var(--accent)"
                  @click="runParse"
                >
                  <Sparkles class="h-3.5 w-3.5" />
                  立即解析预览
                </button>
              </div>
            </div>

            <textarea
              v-model="rawText"
              data-testid="textarea-smart-import"
              rows="8"
              placeholder="直接粘贴试卷或笔记文本（支持题号 1. / 1、 / 第1题，选项 A. B. C. D. 或行内选项，答案：...，解析：...，标签：章节/考点，支持 LaTeX 公式和 ```代码块```）..."
              class="w-full rounded-xl border p-3.5 font-mono text-xs leading-relaxed outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
                color: var(--text-primary);
              "
            />

            <!-- Warnings -->
            <div
              v-if="parseWarnings.length > 0"
              class="rounded-lg border px-3.5 py-2.5 text-xs"
              style="
                background-color: var(--mark-soft);
                border-color: var(--mark-border);
                color: var(--mark-text);
              "
            >
              <div class="mb-1 flex items-center gap-1.5 font-semibold">
                <AlertTriangle class="h-3.5 w-3.5" />
                <span>解析提示 ({{ parseWarnings.length }})</span>
              </div>
              <ul class="list-disc space-y-0.5 pl-4">
                <li v-for="(w, i) in parseWarnings" :key="i">{{ w }}</li>
              </ul>
            </div>

            <!-- Parsed Preview List -->
            <div v-if="drafts.length > 0" class="space-y-3">
              <div class="flex items-center justify-between">
                <h3 class="text-xs font-semibold" style="color: var(--text-secondary)">
                  解析预览（共 {{ drafts.length }} 题，可点击微调）
                </h3>
              </div>

              <div
                v-for="(draft, idx) in drafts"
                :key="draft.tempId"
                data-testid="parsed-draft-card"
                class="rounded-xl border p-4"
                style="
                  background-color: var(--bg-canvas);
                  border-color: var(--border-subtle);
                "
              >
                <div class="mb-2 flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="tabular-nums text-xs font-semibold" style="color: var(--accent)">
                      #{{ idx + 1 }}
                    </span>
                    <AppSelect
                      :model-value="draft.type"
                      :options="draftTypeOptions"
                      size="xs"
                      min-width="120px"
                      surface="surface"
                      title="选择题型"
                      :searchable="false"
                      @update:model-value="draft.type = $event as QuestionType"
                    />
                    <span
                      v-if="draft.warnings.length > 0"
                      class="rounded px-1.5 py-0.5 text-[11px]"
                      style="background-color: var(--mark-soft); color: var(--mark-text)"
                    >
                      需核对
                    </span>
                  </div>

                  <div class="flex items-center gap-1.5">
                    <button
                      type="button"
                      class="rounded border px-2 py-0.5 text-xs"
                      style="
                        border-color: var(--border-subtle);
                        background-color: var(--bg-surface);
                      "
                      @click="editingIndex = editingIndex === idx ? null : idx"
                    >
                      {{ editingIndex === idx ? '收起微调' : '微调' }}
                    </button>
                    <button
                      type="button"
                      class="rounded p-1 opacity-70 hover:opacity-100"
                      style="color: var(--wrong)"
                      @click="removeDraft(idx)"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <!-- Micro-edit view -->
                <div v-if="editingIndex === idx" class="space-y-2.5 pt-1">
                  <div>
                    <label class="mb-1 block text-[11px]" style="color: var(--text-muted)">
                      题干
                    </label>
                    <textarea
                      v-model="draft.stem"
                      rows="3"
                      class="w-full rounded-lg border p-2 text-xs"
                      style="
                        background-color: var(--bg-surface);
                        border-color: var(--border-strong);
                      "
                    />
                  </div>
                  <div v-if="draft.options.length > 0" class="space-y-1.5">
                    <label class="block text-[11px]" style="color: var(--text-muted)">选项</label>
                    <div
                      v-for="opt in draft.options"
                      :key="opt.label"
                      class="flex items-center gap-2"
                    >
                      <span class="w-5 text-xs font-semibold">{{ opt.label }}</span>
                      <input
                        v-model="opt.content"
                        type="text"
                        class="h-8 flex-1 rounded border px-2 text-xs"
                        style="
                          background-color: var(--bg-surface);
                          border-color: var(--border-strong);
                        "
                      />
                    </div>
                  </div>
                  <div class="grid gap-2 sm:grid-cols-2">
                    <div>
                      <label class="mb-1 block text-[11px]" style="color: var(--text-muted)">
                        答案
                      </label>
                      <input
                        :value="formatDraftAnswer(draft)"
                        type="text"
                        class="h-8 w-full rounded border px-2 text-xs"
                        style="
                          background-color: var(--bg-surface);
                          border-color: var(--border-strong);
                        "
                        @input="
                          updateDraftAnswer(draft, ($event.target as HTMLInputElement).value)
                        "
                      />
                    </div>
                    <div>
                      <label class="mb-1 block text-[11px]" style="color: var(--text-muted)">
                        解析
                      </label>
                      <input
                        v-model="draft.analysis"
                        type="text"
                        class="h-8 w-full rounded border px-2 text-xs"
                        style="
                          background-color: var(--bg-surface);
                          border-color: var(--border-strong);
                        "
                      />
                    </div>
                  </div>
                </div>

                <!-- Rich preview view -->
                <div v-else class="space-y-2 text-sm">
                  <RichContent :content="draft.stem" />
                  <div
                    v-if="draft.options.length > 0"
                    class="grid gap-1 text-xs sm:grid-cols-2"
                    style="color: var(--text-secondary)"
                  >
                    <div v-for="opt in draft.options" :key="opt.label" class="flex gap-1.5">
                      <span class="font-semibold">{{ opt.label }}.</span>
                      <RichContent :content="opt.content" />
                    </div>
                  </div>
                  <div class="text-xs" style="color: var(--correct-text)">
                    答案：{{ formatDraftAnswer(draft) || '未识别' }}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Tab 2: JSON Import -->
          <div v-else class="space-y-4">
            <div
              class="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-6 text-center"
              style="border-color: var(--border-strong); background-color: var(--bg-canvas)"
            >
              <FileJson class="h-7 w-7" style="color: var(--accent)" />
              <p class="text-sm font-medium" style="color: var(--text-primary)">
                选择本地 JSON 题库或备份文件
              </p>
              <p class="text-xs" style="color: var(--text-muted)">
                支持墨卷导出格式及 Exameow 题库 JSON 格式，导入时自动合并至本地 IndexedDB
              </p>
              <label
                class="mt-1 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-4 py-2 text-xs font-medium"
                style="
                  background-color: var(--bg-surface);
                  border-color: var(--border-strong);
                "
              >
                <Upload class="h-3.5 w-3.5" />
                <span>选择 JSON 文件</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  class="hidden"
                  @change="handleJsonFilePick"
                />
              </label>
            </div>

            <textarea
              v-model="jsonText"
              rows="6"
              placeholder="或者直接粘贴 JSON 内容..."
              class="w-full rounded-xl border p-3 font-mono text-xs outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
                color: var(--text-primary);
              "
            />

            <p v-if="jsonError" class="text-xs" style="color: var(--wrong)">
              {{ jsonError }}
            </p>
          </div>
        </div>

        <!-- Footer -->
        <div
          class="flex items-center justify-end gap-2 border-t px-5 py-3.5"
          style="border-color: var(--border-subtle)"
        >
          <button
            type="button"
            class="h-9 rounded-lg border px-4 text-sm font-medium"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            v-if="activeTab === 'text'"
            type="button"
            data-testid="btn-confirm-import"
            class="h-9 rounded-lg px-4 text-sm font-medium text-white"
            style="background-color: var(--accent)"
            @click="confirmTextImport"
          >
            确认导入 {{ drafts.length > 0 ? `(${drafts.length} 题)` : '' }}
          </button>
          <button
            v-else
            type="button"
            class="h-9 rounded-lg px-4 text-sm font-medium text-white"
            style="background-color: var(--accent)"
            @click="confirmJsonImport"
          >
            执行 JSON 导入
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
