<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ArrowDown,
  ArrowUp,
  Edit3,
  Eye,
  ImagePlus,
  Plus,
  Trash2,
  Volume2,
  X,
} from 'lucide-vue-next';
import RichContent from './RichContent.vue';
import AppSelect from './AppSelect.vue';
import TagInput from './TagInput.vue';
import type { SelectOption } from '@/utils/selectOptions';
import type {
  AnalysisReviewState,
  CompositeSubQuestion,
  Question,
  QuestionOption,
  QuestionType,
  SubQuestionType,
} from '@/types/models';
import { remoteRepo } from '@/api/remoteRepo';
import { QUESTION_TYPE_LABELS } from '@/utils/grading';
import { extractImageFromClipboard, fileToCompressedDataUrl, insertTextAtCursor } from '@/utils/image';

interface SubQuestionFormItem {
  id: string;
  label: string;
  type: SubQuestionType;
  stem: string;
  options: QuestionOption[];
  answerStr: string;
  analysis: string;
}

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
const analysisReview = ref<AnalysisReviewState>('auto');
const analysisReviewNote = ref('');
const tags = ref<string[]>([]);
const difficulty = ref<1 | 2 | 3>(1);
const audioUrl = ref('');
const uploadingAudio = ref(false);
const audioError = ref('');
const matchingPrompts = ref<QuestionOption[]>([]);
const matchingUnique = ref(false);
const matchingAnswers = ref<string[]>([]);
const subQuestions = ref<SubQuestionFormItem[]>([]);
const previewMode = ref(false);
const stemRef = ref<HTMLTextAreaElement | null>(null);

const typeOptions: SelectOption<QuestionType>[] = [
  { value: 'single', label: QUESTION_TYPE_LABELS.single },
  { value: 'multiple', label: QUESTION_TYPE_LABELS.multiple },
  { value: 'judge', label: QUESTION_TYPE_LABELS.judge },
  { value: 'fill', label: QUESTION_TYPE_LABELS.fill },
  { value: 'short', label: QUESTION_TYPE_LABELS.short },
  { value: 'matching', label: QUESTION_TYPE_LABELS.matching },
  { value: 'ordering', label: QUESTION_TYPE_LABELS.ordering },
  { value: 'composite', label: QUESTION_TYPE_LABELS.composite },
];

const subTypeOptions: SelectOption<SubQuestionType>[] = [
  { value: 'single', label: '单选' },
  { value: 'multiple', label: '多选' },
  { value: 'judge', label: '判断' },
  { value: 'fill', label: '填空' },
  { value: 'short', label: '简答' },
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

const analysisReviewOptions: SelectOption<AnalysisReviewState>[] = [
  { value: 'auto', label: '自动判定（按解析内容）' },
  { value: 'verified', label: '已确认合格' },
  { value: 'rejected', label: '不合格（退回待重写）' },
];

const matchingPoolSelectOptions = computed<SelectOption<string>[]>(() => [
  { value: '', label: '请选择对应选项' },
  ...options.value.map((o) => ({
    value: o.label,
    label: o.content.trim() ? `${o.label}. ${o.content.trim().slice(0, 30)}` : `选项 ${o.label}`,
  })),
]);

const orderingTokens = computed<string[]>(() =>
  (answerStr.value.toUpperCase().match(/[A-Z]/g) ?? []).slice(0, 26),
);

function makeDefaultOptions(count = 4): QuestionOption[] {
  return Array.from({ length: count }, (_, i) => ({
    label: String.fromCharCode(65 + i),
    content: '',
  }));
}

function makeSubQuestionItem(index: number): SubQuestionFormItem {
  const existingIds = new Set(subQuestions.value.map((s) => s.id));
  let seq = index + 1;
  while (existingIds.has(`sub_${seq}`)) seq += 1;
  return {
    id: `sub_${seq}`,
    label: String(index + 1),
    type: 'single',
    stem: '',
    options: makeDefaultOptions(4),
    answerStr: 'A',
    analysis: '',
  };
}

watch(
  () => [props.open, props.editingQuestion] as const,
  () => {
    if (!props.open) return;
    previewMode.value = false;
    audioError.value = '';
    if (props.editingQuestion) {
      const q = props.editingQuestion;
      type.value = q.type;
      stem.value = q.stem;
      options.value = q.options.map((o) => ({ ...o }));
      if (q.type === 'fill') {
        answerStr.value = Array.isArray(q.answer) ? q.answer.join(' | ') : String(q.answer);
      } else if (q.type === 'ordering' || q.type === 'multiple') {
        answerStr.value = Array.isArray(q.answer) ? q.answer.join(', ') : String(q.answer);
      } else {
        answerStr.value = Array.isArray(q.answer) ? q.answer.join(' | ') : String(q.answer);
      }
      analysis.value = q.analysis;
      analysisReview.value = q.analysisReview ?? 'auto';
      analysisReviewNote.value = q.analysisReviewNote ?? '';
      tags.value = [...q.tags];
      difficulty.value = q.difficulty;
      audioUrl.value = q.audioUrl ?? '';
      matchingUnique.value = Boolean(q.matchingUnique);
      matchingPrompts.value = (q.matchingPrompts ?? []).map((p, idx) => ({
        label: p.label || String(idx + 1),
        content: p.content,
      }));
      matchingAnswers.value = matchingPrompts.value.map((_, idx) =>
        (Array.isArray(q.answer) ? String(q.answer[idx] ?? '') : '').trim().toUpperCase(),
      );
      subQuestions.value = (q.subQuestions ?? []).map((sq, idx) => ({
        id: sq.id || `sub_${idx + 1}`,
        label: sq.label || String(idx + 1),
        type: sq.type,
        stem: sq.stem,
        options: sq.options.map((o) => ({ ...o })),
        answerStr: Array.isArray(sq.answer)
          ? sq.type === 'fill'
            ? sq.answer.join(' | ')
            : sq.answer.join(', ')
          : String(sq.answer ?? ''),
        analysis: sq.analysis ?? '',
      }));
    } else {
      type.value = 'single';
      stem.value = '';
      options.value = makeDefaultOptions(4);
      answerStr.value = 'A';
      analysis.value = '';
      analysisReview.value = 'auto';
      analysisReviewNote.value = '';
      tags.value = [];
      difficulty.value = 1;
      audioUrl.value = '';
      matchingPrompts.value = [];
      matchingUnique.value = false;
      matchingAnswers.value = [];
      subQuestions.value = [];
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
  } else if (type.value === 'single' || type.value === 'multiple' || type.value === 'ordering') {
    if (options.value.length < 2) {
      options.value = makeDefaultOptions(4);
    }
    if (type.value === 'ordering' && !answerStr.value.trim()) {
      answerStr.value = options.value.map((o) => o.label).join(', ');
    }
  } else if (type.value === 'matching') {
    if (options.value.length < 2) {
      options.value = makeDefaultOptions(5);
    }
    if (matchingPrompts.value.length === 0) {
      matchingPrompts.value = [
        { label: '1', content: '' },
        { label: '2', content: '' },
      ];
      matchingAnswers.value = ['', ''];
    }
  } else if (type.value === 'composite') {
    options.value = [];
    if (subQuestions.value.length === 0) {
      subQuestions.value = [makeSubQuestionItem(0)];
    }
  } else {
    options.value = [];
  }
}

function addOption() {
  if (options.value.length >= 26) return;
  const nextLabel = String.fromCharCode(65 + options.value.length);
  options.value.push({ label: nextLabel, content: '' });
}

function removeOption(idx: number) {
  const removedLabel = options.value[idx]?.label;
  options.value.splice(idx, 1);
  options.value.forEach((opt, i) => {
    opt.label = String.fromCharCode(65 + i);
  });
  if (removedLabel) {
    matchingAnswers.value = matchingAnswers.value.map((a) => (a === removedLabel ? '' : a));
  }
}

function addMatchingPrompt() {
  matchingPrompts.value.push({
    label: String(matchingPrompts.value.length + 1),
    content: '',
  });
  matchingAnswers.value.push('');
}

function removeMatchingPrompt(idx: number) {
  matchingPrompts.value.splice(idx, 1);
  matchingAnswers.value.splice(idx, 1);
  matchingPrompts.value.forEach((p, i) => {
    p.label = String(i + 1);
  });
}

function initOrderingFromOptions() {
  answerStr.value = options.value.map((o) => o.label).join(', ');
}

function moveOrderingToken(idx: number, dir: -1 | 1) {
  const tokens = [...orderingTokens.value];
  const target = idx + dir;
  if (target < 0 || target >= tokens.length) return;
  const [picked] = tokens.splice(idx, 1);
  tokens.splice(target, 0, picked);
  answerStr.value = tokens.join(', ');
}

function addSubQuestion() {
  subQuestions.value.push(makeSubQuestionItem(subQuestions.value.length));
}

function removeSubQuestion(idx: number) {
  subQuestions.value.splice(idx, 1);
  subQuestions.value.forEach((sq, i) => {
    sq.label = String(i + 1);
  });
}

function moveSubQuestion(idx: number, dir: -1 | 1) {
  const target = idx + dir;
  if (target < 0 || target >= subQuestions.value.length) return;
  const [picked] = subQuestions.value.splice(idx, 1);
  subQuestions.value.splice(target, 0, picked);
  subQuestions.value.forEach((sq, i) => {
    sq.label = String(i + 1);
  });
}

function handleSubTypeChange(subIdx: number) {
  const sq = subQuestions.value[subIdx];
  if (!sq) return;
  if (sq.type === 'judge') {
    sq.options = [
      { label: 'A', content: '正确' },
      { label: 'B', content: '错误' },
    ];
    if (sq.answerStr !== '正确' && sq.answerStr !== '错误') {
      sq.answerStr = '正确';
    }
  } else if (sq.type === 'single' || sq.type === 'multiple') {
    if (sq.options.length < 2) {
      sq.options = makeDefaultOptions(4);
    }
  } else {
    sq.options = [];
  }
}

function addSubOption(subIdx: number) {
  const sq = subQuestions.value[subIdx];
  if (!sq || sq.options.length >= 26) return;
  sq.options.push({
    label: String.fromCharCode(65 + sq.options.length),
    content: '',
  });
}

function removeSubOption(subIdx: number, optIdx: number) {
  const sq = subQuestions.value[subIdx];
  if (!sq) return;
  sq.options.splice(optIdx, 1);
  sq.options.forEach((opt, i) => {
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

async function handleAudioUpload(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  audioError.value = '';
  uploadingAudio.value = true;
  try {
    const res = await remoteRepo.uploadAudio(file);
    audioUrl.value = res.url;
  } catch (err) {
    audioError.value = err instanceof Error ? err.message : '音频上传失败，请确认已连接服务器';
  } finally {
    uploadingAudio.value = false;
    input.value = '';
  }
}

function normalizeSubQuestionAnswer(sq: SubQuestionFormItem): string | string[] {
  const raw = sq.answerStr.trim();
  if (sq.type === 'single') {
    return (raw.match(/[A-Za-z]/)?.[0] ?? 'A').toUpperCase();
  }
  if (sq.type === 'multiple') {
    return Array.from(new Set((raw.toUpperCase().match(/[A-Z]/g) ?? []).sort()));
  }
  if (sq.type === 'fill') {
    const parts = raw
      .split(/\s*[|｜;；]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    return parts.length > 0 ? parts : [''];
  }
  return raw;
}

function submit() {
  if (!stem.value.trim()) return;
  let finalAnswer: string | string[] = answerStr.value.trim();
  const normalizedOptions = options.value.map((o, idx) => ({
    label: (o.label || String.fromCharCode(65 + idx)).toUpperCase(),
    content: o.content.trim(),
  }));

  let finalOptions: QuestionOption[] = [];
  let finalPrompts: QuestionOption[] | undefined;
  let finalMatchingUnique: boolean | undefined;
  let finalSubQuestions: CompositeSubQuestion[] | undefined;

  if (type.value === 'single') {
    finalOptions = normalizedOptions;
    finalAnswer = (String(finalAnswer).match(/[A-Za-z]/)?.[0] ?? 'A').toUpperCase();
  } else if (type.value === 'multiple') {
    finalOptions = normalizedOptions;
    finalAnswer = Array.from(
      new Set((String(finalAnswer).toUpperCase().match(/[A-Z]/g) ?? []).sort()),
    );
  } else if (type.value === 'judge') {
    finalOptions = normalizedOptions;
  } else if (type.value === 'fill') {
    const parts = String(finalAnswer)
      .split(/\s*[|｜;；]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    finalAnswer = parts.length > 0 ? parts : [''];
  } else if (type.value === 'matching') {
    finalOptions = normalizedOptions;
    finalPrompts = matchingPrompts.value.map((p, idx) => ({
      label: p.label.trim() || String(idx + 1),
      content: p.content.trim(),
    }));
    finalMatchingUnique = matchingUnique.value;
    finalAnswer = finalPrompts.map((_, idx) =>
      (matchingAnswers.value[idx] ?? '').trim().toUpperCase(),
    );
  } else if (type.value === 'ordering') {
    finalOptions = normalizedOptions;
    const seq = String(finalAnswer).toUpperCase().match(/[A-Z]/g) ?? [];
    finalAnswer = seq.length > 0 ? seq : finalOptions.map((o) => o.label);
  } else if (type.value === 'composite') {
    finalOptions = [];
    finalSubQuestions = subQuestions.value.map((sq, idx) => {
      const sqAnswer = normalizeSubQuestionAnswer(sq);
      return {
        id: sq.id.trim() || `sub_${idx + 1}`,
        label: sq.label.trim() || String(idx + 1),
        type: sq.type,
        stem: sq.stem.trim(),
        options:
          sq.type === 'single' || sq.type === 'multiple' || sq.type === 'judge'
            ? sq.options.map((o, i) => ({
                label: (o.label || String.fromCharCode(65 + i)).toUpperCase(),
                content: o.content.trim(),
              }))
            : [],
        answer: sqAnswer,
        analysis: sq.analysis.trim() || undefined,
      };
    });
    finalAnswer = finalSubQuestions.map((sq) =>
      Array.isArray(sq.answer) ? sq.answer.join(', ') : String(sq.answer),
    );
  }

  emit('save', {
    bankId: props.bankId,
    type: type.value,
    stem: stem.value.trim(),
    options: finalOptions,
    answer: finalAnswer,
    analysis: analysis.value.trim(),
    analysisReview: analysisReview.value,
    analysisReviewNote:
      analysisReview.value === 'rejected' ? analysisReviewNote.value.trim() : '',
    tags: [...tags.value],
    difficulty: difficulty.value,
    audioUrl: audioUrl.value.trim() || undefined,
    matchingPrompts: finalPrompts,
    matchingUnique: finalMatchingUnique,
    subQuestions: finalSubQuestions,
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

          <!-- Optional Audio -->
          <div
            class="rounded-lg border p-3"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
          >
            <div class="mb-1.5 flex items-center justify-between gap-2">
              <label class="inline-flex items-center gap-1.5 text-xs font-medium" style="color: var(--text-secondary)">
                <Volume2 class="h-3.5 w-3.5" style="color: var(--accent)" />
                <span>配套音频（听力 / 朗读素材，可选）</span>
              </label>
              <label
                class="inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-0.5 text-[11px]"
                style="border-color: var(--border-subtle); background-color: var(--bg-subtle)"
              >
                <span>{{ uploadingAudio ? '上传中...' : '上传音频文件' }}</span>
                <input
                  type="file"
                  accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.opus,.webm"
                  class="hidden"
                  :disabled="uploadingAudio"
                  @change="handleAudioUpload"
                />
              </label>
            </div>
            <div class="flex items-center gap-2">
              <input
                v-model="audioUrl"
                type="text"
                placeholder="音频 URL（例如 /api/v1/uploads/audio/... 或 https://...）"
                class="h-8 flex-1 rounded-lg border px-2.5 text-xs outline-none"
                style="background-color: var(--bg-surface); border-color: var(--border-strong)"
              />
              <button
                v-if="audioUrl"
                type="button"
                class="h-8 rounded-lg border px-2 text-[11px]"
                style="border-color: var(--border-strong); color: var(--text-muted)"
                @click="audioUrl = ''"
              >
                清除
              </button>
            </div>
            <p v-if="audioError" class="mt-1 text-[11px]" style="color: var(--wrong-text)">
              {{ audioError }}
            </p>
            <audio v-if="audioUrl" controls :src="audioUrl" class="mt-2 w-full" />
          </div>

          <!-- Stem / Material -->
          <div>
            <div class="mb-1 flex items-center justify-between">
              <label class="text-xs font-medium" style="color: var(--text-secondary)">
                {{
                  type === 'composite'
                    ? '共享阅读材料 / 听力原文（支持 Markdown / 公式 / 图片）*'
                    : '题干（支持 Markdown / `$公式$` / 代码块 / 粘贴图片）*'
                }}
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
              :rows="type === 'composite' ? 6 : 4"
              :placeholder="type === 'composite' ? '输入阅读材料、对话原文或材料背景...' : '输入题干内容...'"
              class="w-full rounded-lg border p-3 text-sm outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
              "
              @paste="handleStemPaste"
            />
          </div>

          <!-- Options for single/multiple/matching/ordering -->
          <div
            v-if="type === 'single' || type === 'multiple' || type === 'matching' || type === 'ordering'"
            class="space-y-2"
          >
            <div class="flex items-center justify-between">
              <label class="text-xs font-medium" style="color: var(--text-secondary)">
                {{
                  type === 'matching'
                    ? '备选选项池（A–Z，可多于匹配小题数量，如 7 选 5）'
                    : type === 'ordering'
                      ? '待排序句段 / 步骤列表（A–Z）'
                      : '选项（最多支持 A–Z 26 项）'
                }}
              </label>
              <button
                type="button"
                :disabled="options.length >= 26"
                class="inline-flex items-center gap-1 text-xs font-medium disabled:opacity-40"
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

          <!-- Matching Prompts Editor -->
          <div
            v-if="type === 'matching'"
            class="space-y-2.5 rounded-xl border p-3.5"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="text-xs font-semibold" style="color: var(--text-primary)">
                匹配空位 / 子条目及标准答案
              </label>
              <div class="flex items-center gap-3">
                <label class="flex cursor-pointer items-center gap-1.5 text-[11px]" style="color: var(--text-secondary)">
                  <input v-model="matchingUnique" type="checkbox" class="h-3.5 w-3.5 rounded" />
                  <span>禁止重复选同一备选项</span>
                </label>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 text-xs font-medium"
                  style="color: var(--accent)"
                  @click="addMatchingPrompt"
                >
                  <Plus class="h-3.5 w-3.5" />
                  添加空位
                </button>
              </div>
            </div>

            <div
              v-for="(prompt, pIdx) in matchingPrompts"
              :key="`mp-${pIdx}`"
              class="grid grid-cols-1 gap-2 rounded-lg border p-2.5 sm:grid-cols-[28px_1fr_170px_24px] sm:items-center"
              style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
            >
              <span class="text-center text-xs font-semibold" style="color: var(--accent)">
                {{ prompt.label }}
              </span>
              <input
                v-model="prompt.content"
                type="text"
                placeholder="第 N 空上下文 / 待匹配描述"
                class="h-8 rounded-lg border px-2.5 text-xs outline-none"
                style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
              />
              <AppSelect
                :model-value="matchingAnswers[pIdx] ?? ''"
                :options="matchingPoolSelectOptions"
                size="sm"
                full-width
                surface="canvas"
                :searchable="false"
                title="选择匹配答案"
                @update:model-value="matchingAnswers[pIdx] = String($event ?? '')"
              />
              <button
                v-if="matchingPrompts.length > 1"
                type="button"
                class="justify-self-end p-1 opacity-60 hover:opacity-100"
                style="color: var(--wrong)"
                @click="removeMatchingPrompt(pIdx)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <!-- Ordering Answer Editor -->
          <div
            v-if="type === 'ordering'"
            class="space-y-2 rounded-xl border p-3.5"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="text-xs font-semibold" style="color: var(--text-primary)">
                正确排列顺序（如：C, A, B, D）
              </label>
              <button
                type="button"
                class="text-[11px] font-medium hover:underline"
                style="color: var(--accent)"
                @click="initOrderingFromOptions"
              >
                按选项顺序初始化
              </button>
            </div>
            <input
              v-model="answerStr"
              type="text"
              placeholder="输入字母顺序，例如：C, A, B, D"
              class="h-9 w-full rounded-lg border px-3 text-sm"
              style="background-color: var(--bg-surface); border-color: var(--border-strong)"
            />
            <div v-if="orderingTokens.length > 0" class="flex flex-wrap gap-1.5 pt-1">
              <div
                v-for="(tok, tIdx) in orderingTokens"
                :key="`${tok}-${tIdx}`"
                class="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs"
                style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
              >
                <span class="font-semibold" style="color: var(--accent)">{{ tIdx + 1 }}.</span>
                <span class="font-mono font-semibold">{{ tok }}</span>
                <button
                  type="button"
                  :disabled="tIdx === 0"
                  class="rounded p-0.5 disabled:opacity-30"
                  @click="moveOrderingToken(tIdx, -1)"
                >
                  <ArrowUp class="h-3 w-3" />
                </button>
                <button
                  type="button"
                  :disabled="tIdx === orderingTokens.length - 1"
                  class="rounded p-0.5 disabled:opacity-30"
                  @click="moveOrderingToken(tIdx, 1)"
                >
                  <ArrowDown class="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>

          <!-- Composite Sub-questions Editor -->
          <div
            v-if="type === 'composite'"
            class="space-y-3 rounded-xl border p-3.5"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
          >
            <div class="flex items-center justify-between">
              <label class="text-xs font-semibold" style="color: var(--text-primary)">
                复合题小题列表（阅读理解 / 完形 / 听后问答）
              </label>
              <button
                type="button"
                class="inline-flex items-center gap-1 text-xs font-medium"
                style="color: var(--accent)"
                @click="addSubQuestion"
              >
                <Plus class="h-3.5 w-3.5" />
                添加小题
              </button>
            </div>

            <div
              v-for="(sq, sIdx) in subQuestions"
              :key="sq.id"
              class="space-y-2.5 rounded-lg border p-3"
              style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <span class="text-xs font-semibold" style="color: var(--accent)">
                    小题 {{ sIdx + 1 }}
                  </span>
                  <AppSelect
                    :model-value="sq.type"
                    :options="subTypeOptions"
                    size="xs"
                    surface="canvas"
                    min-width="110px"
                    :searchable="false"
                    title="选择小题题型"
                    @update:model-value="
                      sq.type = $event as SubQuestionType;
                      handleSubTypeChange(sIdx);
                    "
                  />
                </div>
                <div class="flex items-center gap-1">
                  <button
                    type="button"
                    :disabled="sIdx === 0"
                    class="rounded p-1 opacity-70 hover:opacity-100 disabled:opacity-30"
                    @click="moveSubQuestion(sIdx, -1)"
                  >
                    <ArrowUp class="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    :disabled="sIdx === subQuestions.length - 1"
                    class="rounded p-1 opacity-70 hover:opacity-100 disabled:opacity-30"
                    @click="moveSubQuestion(sIdx, 1)"
                  >
                    <ArrowDown class="h-3.5 w-3.5" />
                  </button>
                  <button
                    v-if="subQuestions.length > 1"
                    type="button"
                    class="rounded p-1 opacity-70 hover:opacity-100"
                    style="color: var(--wrong)"
                    @click="removeSubQuestion(sIdx)"
                  >
                    <Trash2 class="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <textarea
                v-model="sq.stem"
                rows="2"
                placeholder="输入小题题干..."
                class="w-full rounded-lg border p-2 text-xs outline-none"
                style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
              />

              <div v-if="sq.type === 'single' || sq.type === 'multiple'" class="space-y-1.5">
                <div class="flex items-center justify-between">
                  <span class="text-[11px]" style="color: var(--text-muted)">小题选项</span>
                  <button
                    type="button"
                    :disabled="sq.options.length >= 26"
                    class="inline-flex items-center gap-0.5 text-[11px] font-medium disabled:opacity-40"
                    style="color: var(--accent)"
                    @click="addSubOption(sIdx)"
                  >
                    <Plus class="h-3 w-3" />
                    加选项
                  </button>
                </div>
                <div
                  v-for="(sOpt, oIdx) in sq.options"
                  :key="sOpt.label"
                  class="flex items-center gap-1.5"
                >
                  <span class="w-5 text-center text-[11px] font-semibold">{{ sOpt.label }}</span>
                  <input
                    v-model="sOpt.content"
                    type="text"
                    placeholder="小题选项内容"
                    class="h-8 flex-1 rounded-lg border px-2 text-xs"
                    style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
                  />
                  <button
                    v-if="sq.options.length > 2"
                    type="button"
                    class="p-1 opacity-60 hover:opacity-100"
                    style="color: var(--wrong)"
                    @click="removeSubOption(sIdx, oIdx)"
                  >
                    <Trash2 class="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label class="mb-1 block text-[11px]" style="color: var(--text-muted)">
                    小题答案
                  </label>
                  <AppSelect
                    v-if="sq.type === 'judge'"
                    v-model="sq.answerStr"
                    :options="judgeAnswerOptions"
                    size="xs"
                    full-width
                    surface="canvas"
                    title="选择小题判断答案"
                    :searchable="false"
                  />
                  <input
                    v-else
                    v-model="sq.answerStr"
                    type="text"
                    :placeholder="
                      sq.type === 'single'
                        ? '如 B'
                        : sq.type === 'multiple'
                          ? '如 A, C'
                          : sq.type === 'fill'
                            ? '多空用 | 分隔'
                            : '参考要点'
                    "
                    class="h-8 w-full rounded-lg border px-2.5 text-xs"
                    style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
                  />
                </div>
                <div>
                  <label class="mb-1 block text-[11px]" style="color: var(--text-muted)">
                    小题解析（可选）
                  </label>
                  <input
                    v-model="sq.analysis"
                    type="text"
                    placeholder="本小题独立解析"
                    class="h-8 w-full rounded-lg border px-2.5 text-xs"
                    style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
                  />
                </div>
              </div>
            </div>
          </div>

          <!-- Standard Answer (single/multiple/judge/fill/short) -->
          <div v-if="type !== 'matching' && type !== 'ordering' && type !== 'composite'">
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
          <div class="space-y-2">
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
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                  解析状态标注
                </label>
                <AppSelect
                  :model-value="analysisReview"
                  :options="analysisReviewOptions"
                  size="sm"
                  full-width
                  surface="canvas"
                  title="选择解析状态"
                  :searchable="false"
                  @update:model-value="analysisReview = $event as AnalysisReviewState"
                />
              </div>
              <div v-if="analysisReview === 'rejected'">
                <label class="mb-1 block text-xs font-medium" style="color: var(--wrong-text)">
                  不合格原因说明（供 Task 重写参考）
                </label>
                <input
                  v-model="analysisReviewNote"
                  type="text"
                  placeholder="例如：推导跳步太多、缺少选项辨析"
                  class="h-8 w-full rounded-lg border px-2.5 text-xs outline-none"
                  style="
                    background-color: var(--bg-canvas);
                    border-color: var(--wrong-border);
                  "
                />
              </div>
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
