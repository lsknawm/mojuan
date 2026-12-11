<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  BookOpen,
  CheckCircle2,
  Link2,
  NotebookPen,
  Plus,
  RotateCcw,
  Scissors,
  ShieldCheck,
  ThumbsDown,
  Eye,
  Edit3,
  ImagePlus,
  AlertTriangle,
} from 'lucide-vue-next';
import RichContent from './RichContent.vue';
import type {
  AnalysisReviewState,
  Question,
  QuestionProgress,
  RelationKind,
  ResolvedRelation,
} from '@/types/models';
import { useQuestionsStore } from '@/stores/questions';
import { useToast } from '@/composables/useToast';
import { getAnalysisStatusMeta, resolveEffectiveAnalysisStatus } from '@/utils/analysis';
import { formatAnswerForDisplay } from '@/utils/grading';
import { formatDateTime } from '@/utils/id';
import { extractImageFromClipboard, fileToCompressedDataUrl, insertTextAtCursor } from '@/utils/image';

const props = defineProps<{
  question: Question;
  progress?: QuestionProgress;
  relations: ResolvedRelation[];
  isCorrect?: boolean;
  submitted?: boolean;
  canRedo?: boolean;
}>();

const emit = defineEmits<{
  saveNote: [note: string];
  removeWrongBook: [];
  addWrongBook: [];
  openRelation: [rel: ResolvedRelation];
  addRelation: [];
  redoQuestion: [];
}>();

const questionsStore = useQuestionsStore();
const toast = useToast();

const noteDraft = ref('');
const notePreviewMode = ref(false);
const noteTextareaRef = ref<HTMLTextAreaElement | null>(null);
const noteSavedHint = ref(false);

const rejectBoxOpen = ref(false);
const rejectNoteDraft = ref('');
const savingReview = ref(false);

const REJECT_PRESETS = [
  '步骤太简略',
  '推导或答案有误',
  '缺少选项辨析',
  '公式/格式混乱',
] as const;

const liveQuestion = computed(
  () => questionsStore.questionMap.get(props.question.id) ?? props.question,
);

const canEditAnalysis = computed(
  () =>
    questionsStore.questionMap.has(props.question.id) &&
    questionsStore.canEditQuestion(liveQuestion.value),
);

const analysisStatus = computed(() =>
  resolveEffectiveAnalysisStatus(
    liveQuestion.value.analysis,
    liveQuestion.value.analysisReview,
    liveQuestion.value.subQuestions,
  ),
);

const statusMeta = computed(() => getAnalysisStatusMeta(analysisStatus.value));

const statusBadgeStyle = computed(() => {
  const tone = statusMeta.value.tone;
  if (tone === 'correct') {
    return {
      backgroundColor: 'var(--correct-soft)',
      borderColor: 'var(--correct-border)',
      color: 'var(--correct-text)',
    };
  }
  if (tone === 'mark') {
    return {
      backgroundColor: 'var(--mark-soft)',
      borderColor: 'var(--mark-border)',
      color: 'var(--mark-text)',
    };
  }
  if (tone === 'wrong') {
    return {
      backgroundColor: 'var(--wrong-soft)',
      borderColor: 'var(--wrong-border)',
      color: 'var(--wrong-text)',
    };
  }
  return {
    backgroundColor: 'var(--bg-subtle)',
    borderColor: 'var(--border-subtle)',
    color: 'var(--text-muted)',
  };
});

watch(
  () => [props.question.id, props.progress?.note] as const,
  ([newId], oldVal) => {
    noteDraft.value = props.progress?.note ?? '';
    noteSavedHint.value = false;
    if (!oldVal || newId !== oldVal[0]) {
      rejectBoxOpen.value = false;
      rejectNoteDraft.value = '';
    }
  },
  { immediate: true },
);

function openRejectBox() {
  rejectNoteDraft.value = liveQuestion.value.analysisReviewNote ?? '';
  rejectBoxOpen.value = true;
}

function appendRejectPreset(preset: string) {
  const cur = rejectNoteDraft.value.trim();
  if (!cur) {
    rejectNoteDraft.value = preset;
  } else if (!cur.includes(preset)) {
    rejectNoteDraft.value = `${cur}；${preset}`;
  }
}

async function applyAnalysisReview(review: AnalysisReviewState, note?: string) {
  if (savingReview.value) return;
  savingReview.value = true;
  try {
    await questionsStore.setQuestionAnalysisReview(liveQuestion.value.id, review, note);
    rejectBoxOpen.value = false;
    if (review === 'rejected') {
      toast.info('已标为不合格解析，已自动退回 Task 待重写队列');
    } else if (review === 'verified') {
      toast.success('已确认该题解析合格');
    } else {
      toast.success('已恢复自动判定状态');
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '更新解析状态失败');
  } finally {
    savingReview.value = false;
  }
}

const displayAnswer = computed(() => formatAnswerForDisplay(props.question));

const relationKindLabel: Record<RelationKind, string> = {
  similar: '相似题',
  confusing: '易混淆对比题',
  prerequisite: '前置基础题',
};

function handleNoteBlur() {
  if (noteDraft.value !== (props.progress?.note ?? '')) {
    emit('saveNote', noteDraft.value);
    noteSavedHint.value = true;
    window.setTimeout(() => {
      noteSavedHint.value = false;
    }, 2000);
  }
}

async function handleNotePaste(e: ClipboardEvent) {
  const file = await extractImageFromClipboard(e);
  if (!file) return;
  e.preventDefault();
  const dataUrl = await fileToCompressedDataUrl(file);
  const snippet = `\n![复盘图片](${dataUrl})\n`;
  if (noteTextareaRef.value) {
    noteDraft.value = insertTextAtCursor(noteTextareaRef.value, snippet, noteDraft.value);
  } else {
    noteDraft.value += snippet;
  }
  emit('saveNote', noteDraft.value);
}

async function handleNoteImagePick(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const dataUrl = await fileToCompressedDataUrl(file);
  const snippet = `\n![复盘图片](${dataUrl})\n`;
  if (noteTextareaRef.value) {
    noteDraft.value = insertTextAtCursor(noteTextareaRef.value, snippet, noteDraft.value);
  } else {
    noteDraft.value += snippet;
  }
  emit('saveNote', noteDraft.value);
  input.value = '';
}
</script>

<template>
  <section class="surface-card mt-4 space-y-5 p-5 sm:p-6" data-testid="analysis-panel">
    <!-- Answer Summary Banner -->
    <div
      class="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3"
      :style="{
        backgroundColor:
          submitted && isCorrect === false
            ? 'var(--wrong-soft)'
            : submitted && isCorrect === true
              ? 'var(--correct-soft)'
              : 'var(--bg-subtle)',
        borderColor:
          submitted && isCorrect === false
            ? 'var(--wrong-border)'
            : submitted && isCorrect === true
              ? 'var(--correct-border)'
              : 'var(--border-subtle)',
      }"
    >
      <div class="flex items-center gap-2.5">
        <CheckCircle2
          v-if="submitted && isCorrect"
          class="h-4 w-4 shrink-0"
          style="color: var(--correct)"
        />
        <AlertTriangle
          v-else-if="submitted && isCorrect === false"
          class="h-4 w-4 shrink-0"
          style="color: var(--wrong)"
        />
        <BookOpen v-else class="h-4 w-4 shrink-0" style="color: var(--accent)" />
        <div class="flex min-w-0 flex-wrap items-baseline gap-1 text-sm font-medium" style="color: var(--text-primary)">
          <span class="shrink-0">参考答案：</span>
          <span
            v-if="question.type === 'short' && displayAnswer.length > 180"
            class="text-xs"
            style="color: var(--text-secondary)"
          >
            见下方参考解答
          </span>
          <RichContent
            v-else-if="displayAnswer"
            :content="displayAnswer"
            class="font-semibold"
          />
          <span v-else class="font-semibold">见下方解析</span>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          v-if="canRedo && submitted"
          type="button"
          data-testid="btn-redo-question"
          class="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors"
          style="
            background-color: var(--bg-surface);
            border-color: var(--border-strong);
            color: var(--text-primary);
          "
          title="清除本题当前会话作答，重新作答一次"
          @click="emit('redoQuestion')"
        >
          <RotateCcw class="h-3.5 w-3.5" />
          重做本题
        </button>
        <button
          v-if="progress?.inWrongBook"
          type="button"
          data-testid="btn-remove-wrong-book"
          class="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors"
          style="
            background-color: var(--bg-surface);
            border-color: var(--border-strong);
            color: var(--text-primary);
          "
          @click="emit('removeWrongBook')"
        >
          <Scissors class="h-3.5 w-3.5" />
          移出错题本
        </button>
        <button
          v-else
          type="button"
          class="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors"
          style="
            background-color: var(--bg-surface);
            border-color: var(--border-subtle);
            color: var(--text-muted);
          "
          @click="emit('addWrongBook')"
        >
          加入错题本
        </button>
      </div>
    </div>

    <!-- Official Analysis -->
    <div>
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2">
          <h3
            class="flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase"
            style="color: var(--text-muted)"
          >
            <BookOpen class="h-3.5 w-3.5" />
            题目解析
          </h3>
          <span
            data-testid="analysis-status-badge"
            class="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium"
            :style="statusBadgeStyle"
          >
            {{ statusMeta.label }}
          </span>
        </div>

        <div v-if="canEditAnalysis" class="flex flex-wrap items-center gap-1.5">
          <template v-if="analysisStatus === 'has_analysis'">
            <button
              type="button"
              data-testid="btn-verify-analysis"
              :disabled="savingReview"
              class="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-50"
              style="
                border-color: var(--correct-border);
                background-color: var(--correct-soft);
                color: var(--correct-text);
              "
              @click="applyAnalysisReview('verified')"
            >
              <ShieldCheck class="h-3 w-3" />
              <span>确认合格</span>
            </button>
            <button
              type="button"
              data-testid="btn-reject-analysis"
              :disabled="savingReview"
              class="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-50"
              style="
                border-color: var(--wrong-border);
                background-color: var(--wrong-soft);
                color: var(--wrong-text);
              "
              @click="openRejectBox"
            >
              <ThumbsDown class="h-3 w-3" />
              <span>标为不合格</span>
            </button>
          </template>

          <template v-else-if="analysisStatus === 'verified'">
            <button
              type="button"
              data-testid="btn-unverify-analysis"
              :disabled="savingReview"
              class="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] transition-colors disabled:opacity-50"
              style="
                border-color: var(--border-subtle);
                background-color: var(--bg-subtle);
                color: var(--text-secondary);
              "
              @click="applyAnalysisReview('auto')"
            >
              <RotateCcw class="h-3 w-3" />
              <span>取消确认</span>
            </button>
            <button
              type="button"
              data-testid="btn-reject-analysis"
              :disabled="savingReview"
              class="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-50"
              style="
                border-color: var(--wrong-border);
                background-color: var(--wrong-soft);
                color: var(--wrong-text);
              "
              @click="openRejectBox"
            >
              <ThumbsDown class="h-3 w-3" />
              <span>标为不合格</span>
            </button>
          </template>

          <template v-else-if="analysisStatus === 'rejected'">
            <button
              type="button"
              data-testid="btn-restore-analysis"
              :disabled="savingReview"
              class="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-50"
              style="
                border-color: var(--border-strong);
                background-color: var(--bg-surface);
                color: var(--text-primary);
              "
              @click="applyAnalysisReview('auto')"
            >
              <RotateCcw class="h-3 w-3" />
              <span>恢复已做</span>
            </button>
            <button
              type="button"
              :disabled="savingReview"
              class="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] transition-colors disabled:opacity-50"
              style="
                border-color: var(--wrong-border);
                background-color: var(--wrong-soft);
                color: var(--wrong-text);
              "
              @click="openRejectBox"
            >
              <span>修改说明</span>
            </button>
          </template>

          <template v-else>
            <button
              type="button"
              data-testid="btn-reject-analysis"
              :disabled="savingReview"
              class="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] transition-colors disabled:opacity-50"
              style="
                border-color: var(--border-subtle);
                background-color: var(--bg-subtle);
                color: var(--text-secondary);
              "
              @click="openRejectBox"
            >
              <ThumbsDown class="h-3 w-3" />
              <span>标为待重写</span>
            </button>
          </template>
        </div>
      </div>

      <!-- Inline Reject / Redo Reason Box -->
      <div
        v-if="rejectBoxOpen && canEditAnalysis"
        data-testid="analysis-reject-box"
        class="mb-3 space-y-2.5 rounded-lg border p-3"
        style="
          background-color: var(--wrong-soft);
          border-color: var(--wrong-border);
        "
      >
        <div class="text-xs font-medium" style="color: var(--wrong-text)">
          标记为「解析不合格（退回待重写）」：该题将重新进入 Task 待补写列表
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="preset in REJECT_PRESETS"
            :key="preset"
            type="button"
            class="rounded-full border px-2 py-0.5 text-[11px] transition-colors"
            style="
              background-color: var(--bg-surface);
              border-color: var(--wrong-border);
              color: var(--text-secondary);
            "
            @click="appendRejectPreset(preset)"
          >
            + {{ preset }}
          </button>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <input
            v-model="rejectNoteDraft"
            data-testid="input-reject-note"
            type="text"
            placeholder="可选：填写改进意见供 Task 参考（如：推导跳步太多）"
            class="h-8 min-w-[200px] flex-1 rounded-md border px-2.5 text-xs outline-none"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-strong);
              color: var(--text-primary);
            "
          />
          <button
            type="button"
            data-testid="btn-confirm-reject-analysis"
            :disabled="savingReview"
            class="h-8 rounded-md px-3 text-xs font-medium text-white disabled:opacity-50"
            style="background-color: var(--wrong)"
            @click="applyAnalysisReview('rejected', rejectNoteDraft)"
          >
            确认标为不合格/未做解析
          </button>
          <button
            type="button"
            class="h-8 rounded-md border px-2.5 text-xs"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-strong);
              color: var(--text-secondary);
            "
            @click="rejectBoxOpen = false"
          >
            取消
          </button>
        </div>
      </div>

      <!-- Rejected Warning Banner -->
      <div
        v-if="analysisStatus === 'rejected'"
        data-testid="analysis-rejected-banner"
        class="mb-2.5 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs"
        style="
          background-color: var(--wrong-soft);
          border-color: var(--wrong-border);
          color: var(--wrong-text);
        "
      >
        <AlertTriangle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <div class="space-y-0.5">
          <div class="font-medium">已标为不合格解析（待 Task 重写）</div>
          <div v-if="liveQuestion.analysisReviewNote" class="opacity-90">
            意见说明：{{ liveQuestion.analysisReviewNote }}
          </div>
        </div>
      </div>

      <div class="reading-analysis" style="color: var(--text-primary)">
        <RichContent
          v-if="liveQuestion.analysis"
          :content="liveQuestion.analysis"
        />
        <p
          v-else-if="
            liveQuestion.type === 'composite' &&
            liveQuestion.subQuestions?.some((sq) => Boolean(sq.analysis?.trim()))
          "
          class="text-sm"
          style="color: var(--text-secondary)"
        >
          各小题分项解析已展示于上方题卡内，亦可在下方复盘笔记中补充总结。
        </p>
        <p v-else class="text-sm" style="color: var(--text-muted)">暂无解析，可在下方复盘笔记中补充或编辑题目。</p>
      </div>
    </div>

    <!-- Personal Markdown Note -->
    <div class="border-t pt-4" style="border-color: var(--border-subtle)">
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 text-xs font-semibold" style="color: var(--text-secondary)">
          <NotebookPen class="h-3.5 w-3.5 shrink-0" style="color: var(--accent)" />
          <span>个人复盘笔记（失焦保存 · 支持贴图）</span>
        </div>
        <div class="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          <span v-if="noteSavedHint" class="text-[11px]" style="color: var(--correct)">
            已保存
          </span>
          <span
            v-else-if="progress?.noteUpdatedAt"
            class="tabular-nums hidden text-[11px] sm:inline"
            style="color: var(--text-faint)"
          >
            {{ formatDateTime(progress.noteUpdatedAt) }}
          </span>
          <label
            class="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-[11px]"
            style="
              border-color: var(--border-subtle);
              background-color: var(--bg-subtle);
              color: var(--text-secondary);
            "
            title="插入图片"
          >
            <ImagePlus class="h-3 w-3 shrink-0" />
            <span>插图</span>
            <input type="file" accept="image/*" class="hidden" @change="handleNoteImagePick" />
          </label>
          <button
            type="button"
            class="inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-[11px]"
            style="
              border-color: var(--border-subtle);
              background-color: var(--bg-subtle);
              color: var(--text-secondary);
            "
            @click="notePreviewMode = !notePreviewMode"
          >
            <Eye v-if="!notePreviewMode" class="h-3 w-3 shrink-0" />
            <Edit3 v-else class="h-3 w-3 shrink-0" />
            <span>{{ notePreviewMode ? '编辑' : '预览' }}</span>
          </button>
        </div>
      </div>

      <div
        v-if="notePreviewMode"
        class="min-h-[84px] rounded-lg border p-3 text-sm"
        style="
          background-color: var(--bg-canvas);
          border-color: var(--border-subtle);
        "
      >
        <RichContent v-if="noteDraft.trim()" :content="noteDraft" />
        <span v-else class="text-xs" style="color: var(--text-faint)">暂无笔记内容</span>
      </div>
      <textarea
        v-else
        ref="noteTextareaRef"
        v-model="noteDraft"
        data-testid="note-textarea"
        rows="3"
        placeholder="记录易错点、二级结论或解题灵感...（失焦自动保存，支持 Ctrl+V 粘贴截图）"
        class="w-full resize-y rounded-lg border p-3 text-sm leading-relaxed outline-none"
        style="
          background-color: var(--bg-canvas);
          border-color: var(--border-subtle);
          color: var(--text-primary);
        "
        @blur="handleNoteBlur"
        @paste="handleNotePaste"
      />
    </div>

    <!-- Bidirectional Related Questions -->
    <div class="border-t pt-4" style="border-color: var(--border-subtle)">
      <div class="mb-2.5 flex items-center justify-between">
        <div class="flex items-center gap-1.5 text-xs font-semibold" style="color: var(--text-secondary)">
          <Link2 class="h-3.5 w-3.5" style="color: var(--accent)" />
          <span>关联题目对照 ({{ relations.length }})</span>
        </div>
        <button
          type="button"
          data-testid="btn-add-relation"
          class="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors"
          style="
            background-color: var(--bg-subtle);
            border-color: var(--border-subtle);
            color: var(--text-primary);
          "
          @click="emit('addRelation')"
        >
          <Plus class="h-3.5 w-3.5" />
          <span>关联对比题</span>
        </button>
      </div>

      <div v-if="relations.length > 0" class="space-y-2">
        <button
          v-for="item in relations"
          :key="item.relation.id"
          type="button"
          data-testid="related-question-item"
          class="flex w-full items-start justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors"
          style="
            background-color: var(--bg-canvas);
            border-color: var(--border-subtle);
          "
          @click="emit('openRelation', item)"
        >
          <div class="min-w-0 flex-1">
            <div class="mb-1 flex flex-wrap items-center gap-1.5">
              <span
                class="rounded px-1.5 py-0.5 text-[11px] font-medium"
                style="
                  background-color: var(--accent-soft);
                  color: var(--accent);
                "
              >
                {{ relationKindLabel[item.relation.kind] }}
              </span>
              <span v-if="item.relation.note" class="text-xs" style="color: var(--text-muted)">
                {{ item.relation.note }}
              </span>
            </div>
            <RichContent :content="item.relatedQuestion.stem" compact class="text-xs" />
          </div>
          <span class="shrink-0 text-xs font-medium" style="color: var(--accent)">对照查看 →</span>
        </button>
      </div>
      <p v-else class="text-xs" style="color: var(--text-faint)">
        可将本题与易混淆题、相似变式或前置基础题双向关联，刷题时随时侧边对照。
      </p>
    </div>
  </section>
</template>
