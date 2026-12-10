<script setup lang="ts">
import { ref, watch } from 'vue';
import { Eye, Edit3, ImagePlus, Plus, Trash2, X } from 'lucide-vue-next';
import RichContent from './RichContent.vue';
import AppSelect from './AppSelect.vue';
import TagInput from './TagInput.vue';
import type { SelectOption } from '@/utils/selectOptions';
import type { Question, QuestionOption, QuestionType } from '@/types/models';
import { extractImageFromClipboard, fileToCompressedDataUrl, insertTextAtCursor } from '@/utils/image';

const props = defineProps<{
  open: boolean;
  bankId: string;
  editingQuestion?: Question | null;
}>();

const emit = defineEmits<{
  close: [];
  save: [
    payload: Omit<Question, 'id' | 'bankId' | 'orderIndex' | 'createdAt' | 'updatedAt'> & {
      bankId?: string;
    },
  ];
}>();

const type = ref<QuestionType>('single');
const stem = ref('');
const options = ref<QuestionOption[]>([]);
const answerStr = ref('A');
const analysis = ref('');
const tags = ref<string[]>([]);
const difficulty = ref<1 | 2 | 3>(1);
const previewMode = ref(false);
const stemRef = ref<HTMLTextAreaElement | null>(null);

const typeOptions: SelectOption<QuestionType>[] = [
  { value: 'single', label: '单选题' },
  { value: 'multiple', label: '多选题' },
  { value: 'judge', label: '判断题' },
  { value: 'fill', label: '填空题' },
  { value: 'short', label: '简答题' },
];

const difficultyOptions: SelectOption<1 | 2 | 3>[] = [
  { value: 1, label: '基础' },
  { value: 2, label: '进阶' },
  { value: 3, label: '拔高' },
];

const judgeAnswerOptions: SelectOption<string>[] = [
  { value: '正确', label: '正确' },
  { value: '错误', label: '错误' },
];

watch(
  () => [props.open, props.editingQuestion] as const,
  () => {
    if (!props.open) return;
    previewMode.value = false;
    if (props.editingQuestion) {
      const q = props.editingQuestion;
      type.value = q.type;
      stem.value = q.stem;
      options.value = q.options.map((o) => ({ ...o }));
      answerStr.value = Array.isArray(q.answer) ? q.answer.join(' | ') : String(q.answer);
      analysis.value = q.analysis;
      tags.value = [...q.tags];
      difficulty.value = q.difficulty;
    } else {
      type.value = 'single';
      stem.value = '';
      options.value = [
        { label: 'A', content: '' },
        { label: 'B', content: '' },
        { label: 'C', content: '' },
        { label: 'D', content: '' },
      ];
      answerStr.value = 'A';
      analysis.value = '';
      tags.value = [];
      difficulty.value = 1;
    }
  },
  { immediate: true },
);

function handleTypeChange() {
  if (type.value === 'judge') {
    options.value = [
      { label: 'A', content: '正确' },
      { label: 'B', content: '错误' },
    ];
    if (answerStr.value !== '正确' && answerStr.value !== '错误') {
      answerStr.value = '正确';
    }
  } else if (type.value === 'single' || type.value === 'multiple') {
    if (options.value.length < 2) {
      options.value = [
        { label: 'A', content: '' },
        { label: 'B', content: '' },
        { label: 'C', content: '' },
        { label: 'D', content: '' },
      ];
    }
  } else {
    options.value = [];
  }
}

function addOption() {
  const nextLabel = String.fromCharCode(65 + options.value.length);
  options.value.push({ label: nextLabel, content: '' });
}

function removeOption(idx: number) {
  options.value.splice(idx, 1);
  options.value.forEach((opt, i) => {
    opt.label = String.fromCharCode(65 + i);
  });
}

async function handleStemPaste(e: ClipboardEvent) {
  const file = await extractImageFromClipboard(e);
  if (!file) return;
  e.preventDefault();
  const dataUrl = await fileToCompressedDataUrl(file);
  const snippet = `\n![配图](${dataUrl})\n`;
  if (stemRef.value) {
    stem.value = insertTextAtCursor(stemRef.value, snippet, stem.value);
  } else {
    stem.value += snippet;
  }
}

async function handleImageUpload(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const dataUrl = await fileToCompressedDataUrl(file);
  const snippet = `\n![配图](${dataUrl})\n`;
  if (stemRef.value) {
    stem.value = insertTextAtCursor(stemRef.value, snippet, stem.value);
  } else {
    stem.value += snippet;
  }
  input.value = '';
}

function submit() {
  if (!stem.value.trim()) return;
  let finalAnswer: string | string[] = answerStr.value.trim();
  if (type.value === 'single') {
    finalAnswer = (finalAnswer.match(/[A-Fa-f]/)?.[0] ?? 'A').toUpperCase();
  } else if (type.value === 'multiple') {
    finalAnswer = Array.from(
      new Set((finalAnswer.toUpperCase().match(/[A-F]/g) ?? []).sort()),
    );
  } else if (type.value === 'fill') {
    finalAnswer = finalAnswer
      .split(/\s*[|｜;；]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (finalAnswer.length === 0) finalAnswer = [''];
  }

  emit('save', {
    bankId: props.bankId,
    type: type.value,
    stem: stem.value.trim(),
    options:
      type.value === 'single' || type.value === 'multiple' || type.value === 'judge'
        ? options.value.map((o) => ({ ...o, content: o.content.trim() }))
        : [],
    answer: finalAnswer,
    analysis: analysis.value.trim(),
    tags: [...tags.value],
    difficulty: difficulty.value,
  });
}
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
        class="surface-card flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden"
        style="box-shadow: var(--shadow-lg)"
        data-testid="question-editor-modal"
      >
        <div
          class="flex items-center justify-between border-b px-5 py-3.5"
          style="border-color: var(--border-subtle)"
        >
          <h2 class="text-base font-semibold" style="color: var(--text-primary)">
            {{ editingQuestion ? '编辑题目' : '单题录入' }}
          </h2>
          <button
            type="button"
            class="rounded-md p-1 opacity-70 hover:opacity-100"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <form class="flex-1 space-y-4 overflow-y-auto p-5" @submit.prevent="submit">
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                题型
              </label>
              <AppSelect
                :model-value="type"
                :options="typeOptions"
                full-width
                surface="canvas"
                title="选择题型"
                :searchable="false"
                @update:model-value="
                  type = $event as QuestionType;
                  handleTypeChange();
                "
              />
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                难度
              </label>
              <AppSelect
                :model-value="difficulty"
                :options="difficultyOptions"
                full-width
                surface="canvas"
                title="选择难度"
                :searchable="false"
                @update:model-value="difficulty = $event as 1 | 2 | 3"
              />
            </div>
          </div>

          <div>
            <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
              知识点标签（支持 `/` 分层与快捷标签）
            </label>
            <TagInput v-model="tags" />
          </div>

          <!-- Stem -->
          <div>
            <div class="mb-1 flex items-center justify-between">
              <label class="text-xs font-medium" style="color: var(--text-secondary)">
                题干（支持 Markdown / `$公式$` / 代码块 / 粘贴图片）*
              </label>
              <div class="flex items-center gap-1.5">
                <label
                  class="inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-0.5 text-[11px]"
                  style="
                    border-color: var(--border-subtle);
                    background-color: var(--bg-subtle);
                  "
                >
                  <ImagePlus class="h-3 w-3" />
                  <span>插图</span>
                  <input type="file" accept="image/*" class="hidden" @change="handleImageUpload" />
                </label>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px]"
                  style="
                    border-color: var(--border-subtle);
                    background-color: var(--bg-subtle);
                  "
                  @click="previewMode = !previewMode"
                >
                  <Eye v-if="!previewMode" class="h-3 w-3" />
                  <Edit3 v-else class="h-3 w-3" />
                  <span>{{ previewMode ? '编辑' : '预览' }}</span>
                </button>
              </div>
            </div>

            <div
              v-if="previewMode"
              class="min-h-[110px] rounded-lg border p-3 text-sm"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-subtle);
              "
            >
              <RichContent :content="stem" />
            </div>
            <textarea
              v-else
              ref="stemRef"
              v-model="stem"
              required
              rows="4"
              placeholder="输入题干内容..."
              class="w-full rounded-lg border p-3 text-sm outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
              "
              @paste="handleStemPaste"
            />
          </div>

          <!-- Options for single/multiple -->
          <div v-if="type === 'single' || type === 'multiple'" class="space-y-2">
            <div class="flex items-center justify-between">
              <label class="text-xs font-medium" style="color: var(--text-secondary)">选项</label>
              <button
                type="button"
                class="inline-flex items-center gap-1 text-xs font-medium"
                style="color: var(--accent)"
                @click="addOption"
              >
                <Plus class="h-3.5 w-3.5" />
                添加选项
              </button>
            </div>
            <div v-for="(opt, idx) in options" :key="opt.label" class="flex items-center gap-2">
              <span class="w-6 text-center text-xs font-semibold">{{ opt.label }}</span>
              <input
                v-model="opt.content"
                type="text"
                placeholder="选项内容（支持公式）"
                class="h-9 flex-1 rounded-lg border px-2.5 text-sm"
                style="
                  background-color: var(--bg-canvas);
                  border-color: var(--border-strong);
                "
              />
              <button
                v-if="options.length > 2"
                type="button"
                class="p-1 opacity-60 hover:opacity-100"
                style="color: var(--wrong)"
                @click="removeOption(idx)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <!-- Answer -->
          <div>
            <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
              {{
                type === 'single'
                  ? '正确答案（如：B）'
                  : type === 'multiple'
                    ? '正确答案（多个字母如：A, C 或 AC）'
                    : type === 'judge'
                      ? '正确答案（正确 / 错误）'
                      : type === 'fill'
                        ? '参考填空答案（多空用 | 分隔）'
                        : '参考答案要点'
              }}
            </label>
            <AppSelect
              v-if="type === 'judge'"
              v-model="answerStr"
              :options="judgeAnswerOptions"
              full-width
              surface="canvas"
              title="选择正确答案"
              :searchable="false"
            />
            <input
              v-else
              v-model="answerStr"
              type="text"
              class="h-9 w-full rounded-lg border px-3 text-sm"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
              "
            />
          </div>

          <!-- Analysis -->
          <div>
            <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
              题目解析（Markdown / LaTeX / 代码）
            </label>
            <textarea
              v-model="analysis"
              rows="3"
              placeholder="输入详细解析过程..."
              class="w-full rounded-lg border p-3 text-sm outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
              "
            />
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
              data-testid="btn-save-question"
              class="h-9 rounded-lg px-5 text-sm font-medium text-white"
              style="background-color: var(--accent)"
            >
              保存题目
            </button>
          </div>
        </form>
      </div>
    </div>
  </Teleport>
</template>
