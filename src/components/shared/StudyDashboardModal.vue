<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  BarChart3,
  Brain,
  CheckCircle2,
  Flame,
  RefreshCw,
  Target,
  TrendingUp,
  X,
} from 'lucide-vue-next';
import { hasAuthToken } from '@/api/client';
import { remoteRepo } from '@/api/remoteRepo';
import { useExamsStore } from '@/stores/exams';
import { useQuestionsStore } from '@/stores/questions';
import type { StudyDailyActivity, StudyOverviewStats, StudyTagMastery } from '@/types/models';
import { formatTagLeaf } from '@/utils/tags';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
  startDueReview: [];
  practiceTag: [tag: string];
  goExams: [];
}>();

const questionsStore = useQuestionsStore();
const examsStore = useExamsStore();

const loading = ref(false);
const stats = ref<StudyOverviewStats | null>(null);
const activeDayTip = ref<StudyDailyActivity | null>(null);
const activeExamTip = ref<StudyOverviewStats['examTrend'][number] | null>(null);

function buildLocalFallbackStats(): StudyOverviewStats {
  const now = Date.now();
  const oneDay = 86_400_000;
  const toKey = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
  const dayBuckets = new Map<string, { count: number; correct: number }>();

  let totalAnswered = 0;
  let totalCorrect = 0;
  let wrongBookCount = 0;
  const tagAgg = new Map<string, { total: number; answered: number; correct: number }>();

  for (const q of questionsStore.questions) {
    const p = questionsStore.getProgress(q.id);
    if (p) {
      totalAnswered += p.attempts;
      totalCorrect += p.correctCount;
      if (p.inWrongBook) wrongBookCount += 1;
      if (p.lastAnsweredAt && p.lastAnsweredAt > 0) {
        const key = toKey(p.lastAnsweredAt);
        const b = dayBuckets.get(key) ?? { count: 0, correct: 0 };
        b.count += Math.max(1, p.attempts);
        b.correct += p.correctCount;
        dayBuckets.set(key, b);
      }
    }
    const isAns = Boolean(p && p.attempts > 0 && p.status !== 'unanswered');
    const isOk = p?.status === 'correct';
    for (const tag of q.tags) {
      const s = tagAgg.get(tag) ?? { total: 0, answered: 0, correct: 0 };
      s.total += 1;
      if (isAns) s.answered += 1;
      if (isOk) s.correct += 1;
      tagAgg.set(tag, s);
    }
  }

  const dailyActivity: StudyDailyActivity[] = [];
  for (let i = 83; i >= 0; i -= 1) {
    const key = toKey(now - i * oneDay);
    const b = dayBuckets.get(key);
    dailyActivity.push({ date: key, count: b?.count ?? 0, correct: b?.correct ?? 0 });
  }

  const todayCount = dayBuckets.get(toKey(now))?.count ?? 0;
  const tagMastery: StudyTagMastery[] = Array.from(tagAgg.entries())
    .sort((a, b) => b[1].answered - a[1].answered || b[1].total - a[1].total)
    .slice(0, 12)
    .map(([tag, s]) => ({
      tag,
      total: s.total,
      answered: s.answered,
      correct: s.correct,
      accuracy: s.answered > 0 ? Math.round((s.correct / s.answered) * 1000) / 10 : 0,
    }));

  const examTrend = examsStore.exams
    .filter((e) => e.status === 'submitted')
    .sort((a, b) => (a.submittedAt ?? a.updatedAt) - (b.submittedAt ?? b.updatedAt))
    .slice(-20)
    .map((e) => ({
      id: e.id,
      title: e.title,
      earnedScore: e.earnedScore,
      totalScore: e.totalScore,
      scorePercent: e.totalScore > 0 ? Math.round((e.earnedScore / e.totalScore) * 1000) / 10 : 0,
      accuracy: e.accuracy,
      submittedAt: e.submittedAt ?? e.updatedAt,
    }));

  return {
    dailyActivity,
    totalAnswered,
    totalCorrect,
    overallAccuracy: totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 1000) / 10 : 0,
    todayCount,
    streakDays: todayCount > 0 ? 1 : 0,
    dueReviewCount: questionsStore.dueReviewQuestions.length,
    wrongBookCount,
    tagMastery,
    examTrend,
  };
}

async function loadStats() {
  loading.value = true;
  try {
    if (hasAuthToken()) {
      stats.value = await remoteRepo.fetchStudyOverview();
    } else {
      stats.value = buildLocalFallbackStats();
    }
  } catch {
    stats.value = buildLocalFallbackStats();
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      activeDayTip.value = null;
      activeExamTip.value = null;
      void loadStats();
    }
  },
  { immediate: true },
);

const effectiveDueCount = computed(() =>
  Math.max(questionsStore.dueReviewQuestions.length, stats.value?.dueReviewCount ?? 0),
);

const heatmapColumns = computed(() => {
  const days = stats.value?.dailyActivity ?? [];
  const cols: StudyDailyActivity[][] = [];
  for (let i = 0; i < days.length; i += 7) {
    cols.push(days.slice(i, i + 7));
  }
  return cols;
});

function heatCellColor(count: number): string {
  if (count <= 0) return 'var(--bg-subtle)';
  if (count < 5) return 'rgba(22, 163, 74, 0.25)';
  if (count < 15) return 'rgba(22, 163, 74, 0.5)';
  if (count < 30) return 'rgba(22, 163, 74, 0.75)';
  return 'rgb(21, 128, 61)';
}

const chartGeometry = computed(() => {
  const pts = stats.value?.examTrend ?? [];
  const w = 520;
  const h = 140;
  const padL = 34;
  const padR = 16;
  const padT = 14;
  const padB = 22;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const coords = pts.map((pt, idx) => {
    const x = pts.length === 1 ? padL + innerW / 2 : padL + (idx / (pts.length - 1)) * innerW;
    const clamped = Math.max(0, Math.min(100, pt.scorePercent));
    const y = padT + (1 - clamped / 100) * innerH;
    return { x, y, pt };
  });

  const linePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPath =
    coords.length >= 2
      ? `M ${coords[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} L ${coords
          .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
          .join(' L ')} L ${coords[coords.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)} Z`
      : '';

  return { w, h, padL, padR, padT, innerW, innerH, coords, linePoints, areaPath };
});

function barColor(acc: number): string {
  if (acc >= 80) return 'var(--correct)';
  if (acc >= 60) return 'var(--accent)';
  return 'var(--wrong)';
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
        class="surface-card flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden"
        style="box-shadow: var(--shadow-lg)"
        data-testid="study-dashboard-modal"
      >
        <!-- Header -->
        <div
          class="flex items-center justify-between border-b px-5 py-3.5"
          style="border-color: var(--border-subtle)"
        >
          <div class="flex items-center gap-2">
            <BarChart3 class="h-4 w-4" style="color: var(--accent)" />
            <h2 class="text-base font-semibold" style="color: var(--text-primary)">
              考研备考数据看板
            </h2>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              :disabled="loading"
              class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs disabled:opacity-50"
              style="border-color: var(--border-strong); color: var(--text-secondary)"
              @click="loadStats"
            >
              <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" />
              <span>刷新</span>
            </button>
            <button
              type="button"
              class="rounded-md p-1 opacity-70 hover:opacity-100"
              @click="emit('close')"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </div>

        <!-- Body -->
        <div v-if="stats" class="flex-1 space-y-5 overflow-y-auto p-5">
          <!-- KPI Grid -->
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div
              class="rounded-xl border p-3.5"
              style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
            >
              <div class="flex items-center gap-1.5 text-[11px]" style="color: var(--text-muted)">
                <CheckCircle2 class="h-3.5 w-3.5" style="color: var(--accent)" />
                <span>累计答题次数</span>
              </div>
              <div class="tabular-nums mt-1.5 text-2xl font-semibold" style="color: var(--text-primary)">
                {{ stats.totalAnswered }}
              </div>
              <div class="tabular-nums mt-0.5 text-[11px]" style="color: var(--text-muted)">
                今日已刷 {{ stats.todayCount }} 题
              </div>
            </div>

            <div
              class="rounded-xl border p-3.5"
              style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
            >
              <div class="flex items-center gap-1.5 text-[11px]" style="color: var(--text-muted)">
                <Target class="h-3.5 w-3.5" style="color: var(--correct)" />
                <span>历史作答正确率</span>
              </div>
              <div class="tabular-nums mt-1.5 text-2xl font-semibold" style="color: var(--correct)">
                {{ stats.overallAccuracy }}%
              </div>
              <div class="tabular-nums mt-0.5 text-[11px]" style="color: var(--text-muted)">
                当前错题本 {{ stats.wrongBookCount }} 题
              </div>
            </div>

            <div
              class="rounded-xl border p-3.5"
              style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
            >
              <div class="flex items-center gap-1.5 text-[11px]" style="color: var(--text-muted)">
                <Flame class="h-3.5 w-3.5" style="color: #ea580c" />
                <span>连续打卡天数</span>
              </div>
              <div class="tabular-nums mt-1.5 text-2xl font-semibold" style="color: var(--text-primary)">
                {{ stats.streakDays }} <span class="text-xs font-normal">天</span>
              </div>
              <div class="mt-0.5 text-[11px]" style="color: var(--text-muted)">
                坚持每日刻意练习
              </div>
            </div>

            <div
              class="flex flex-col justify-between rounded-xl border p-3.5"
              :style="{
                backgroundColor: effectiveDueCount > 0 ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                borderColor: effectiveDueCount > 0 ? 'var(--accent-border)' : 'var(--border-subtle)',
              }"
            >
              <div>
                <div class="flex items-center gap-1.5 text-[11px]" style="color: var(--text-muted)">
                  <Brain class="h-3.5 w-3.5" style="color: var(--accent)" />
                  <span>遗忘曲线待复习</span>
                </div>
                <div
                  class="tabular-nums mt-1.5 text-2xl font-semibold"
                  :style="{ color: effectiveDueCount > 0 ? 'var(--accent)' : 'var(--text-primary)' }"
                >
                  {{ effectiveDueCount }} <span class="text-xs font-normal">题</span>
                </div>
              </div>
              <button
                v-if="questionsStore.dueReviewQuestions.length > 0"
                type="button"
                data-testid="btn-dashboard-due-review"
                class="mt-1.5 w-full rounded-lg py-1 text-[11px] font-medium text-white"
                style="background-color: var(--accent)"
                @click="
                  emit('close');
                  emit('startDueReview');
                "
              >
                立即复习到期题目
              </button>
              <div v-else class="mt-1 text-[11px]" style="color: var(--text-muted)">
                今日待复习已清空
              </div>
            </div>
          </div>

          <!-- 12-Week Activity Heatmap -->
          <div
            class="space-y-2.5 rounded-xl border p-4"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-xs font-semibold" style="color: var(--text-primary)">
                近 12 周刷题活跃热力图（84 天）
              </div>
              <div class="flex items-center gap-1 text-[10px]" style="color: var(--text-muted)">
                <span v-if="activeDayTip" class="mr-2 font-medium" style="color: var(--text-primary)">
                  {{ activeDayTip.date }} · 作答 {{ activeDayTip.count }} 题 · 正确 {{ activeDayTip.correct }} 题
                </span>
                <span>少</span>
                <span class="h-2.5 w-2.5 rounded-sm" :style="{ backgroundColor: heatCellColor(0) }" />
                <span class="h-2.5 w-2.5 rounded-sm" :style="{ backgroundColor: heatCellColor(2) }" />
                <span class="h-2.5 w-2.5 rounded-sm" :style="{ backgroundColor: heatCellColor(8) }" />
                <span class="h-2.5 w-2.5 rounded-sm" :style="{ backgroundColor: heatCellColor(20) }" />
                <span class="h-2.5 w-2.5 rounded-sm" :style="{ backgroundColor: heatCellColor(35) }" />
                <span>多</span>
              </div>
            </div>

            <div class="overflow-x-auto pb-1">
              <div class="inline-grid grid-flow-col gap-1.5" style="grid-auto-columns: minmax(14px, 1fr)">
                <div
                  v-for="(col, cIdx) in heatmapColumns"
                  :key="cIdx"
                  class="grid grid-rows-7 gap-1.5"
                >
                  <button
                    v-for="cell in col"
                    :key="cell.date"
                    type="button"
                    class="h-3.5 w-3.5 rounded-[3px] transition-transform hover:scale-125"
                    :style="{ backgroundColor: heatCellColor(cell.count) }"
                    :title="`${cell.date}: 作答 ${cell.count} 题，正确 ${cell.correct} 题`"
                    @mouseenter="activeDayTip = cell"
                    @click="activeDayTip = cell"
                  />
                </div>
              </div>
            </div>
          </div>

          <!-- Two Column Lower Section: Exam Trend & Tag Mastery -->
          <div class="grid gap-4 lg:grid-cols-2">
            <!-- Exam Score Trend -->
            <div
              class="space-y-3 rounded-xl border p-4"
              style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-1.5 text-xs font-semibold" style="color: var(--text-primary)">
                  <TrendingUp class="h-3.5 w-3.5" style="color: var(--accent)" />
                  <span>模考得分率曲线</span>
                </div>
                <span v-if="activeExamTip" class="tabular-nums truncate text-[11px]" style="color: var(--accent)">
                  {{ activeExamTip.title }} · {{ activeExamTip.earnedScore }}/{{ activeExamTip.totalScore }} ({{ activeExamTip.scorePercent }}%)
                </span>
              </div>

              <div v-if="stats.examTrend.length > 0">
                <svg
                  :viewBox="`0 0 ${chartGeometry.w} ${chartGeometry.h}`"
                  class="h-36 w-full overflow-visible"
                >
                  <g v-for="pct in [0, 50, 60, 80, 100]" :key="pct">
                    <line
                      :x1="chartGeometry.padL"
                      :x2="chartGeometry.w - chartGeometry.padR"
                      :y1="chartGeometry.padT + (1 - pct / 100) * chartGeometry.innerH"
                      :y2="chartGeometry.padT + (1 - pct / 100) * chartGeometry.innerH"
                      stroke="currentColor"
                      stroke-opacity="0.12"
                      stroke-dasharray="3 3"
                    />
                    <text
                      :x="chartGeometry.padL - 6"
                      :y="chartGeometry.padT + (1 - pct / 100) * chartGeometry.innerH + 3"
                      text-anchor="end"
                      font-size="9"
                      fill="currentColor"
                      opacity="0.55"
                    >
                      {{ pct }}%
                    </text>
                  </g>

                  <path
                    v-if="chartGeometry.areaPath"
                    :d="chartGeometry.areaPath"
                    fill="var(--accent)"
                    fill-opacity="0.12"
                  />
                  <polyline
                    v-if="chartGeometry.coords.length >= 2"
                    :points="chartGeometry.linePoints"
                    fill="none"
                    stroke="var(--accent)"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />

                  <g v-for="item in chartGeometry.coords" :key="item.pt.id">
                    <circle
                      :cx="item.x"
                      :cy="item.y"
                      r="4"
                      fill="var(--bg-surface)"
                      stroke="var(--accent)"
                      stroke-width="2"
                      class="cursor-pointer"
                      @mouseenter="activeExamTip = item.pt"
                      @click="activeExamTip = item.pt"
                    >
                      <title>{{ item.pt.title }}: {{ item.pt.earnedScore }}/{{ item.pt.totalScore }} ({{ item.pt.scorePercent }}%)</title>
                    </circle>
                  </g>
                </svg>
              </div>
              <div v-else class="flex h-36 flex-col items-center justify-center gap-2 text-center text-xs" style="color: var(--text-muted)">
                <span>暂无已交卷的模考记录</span>
                <button
                  type="button"
                  class="rounded-lg border px-3 py-1 text-[11px] font-medium"
                  style="border-color: var(--accent-border); color: var(--accent)"
                  @click="
                    emit('close');
                    emit('goExams');
                  "
                >
                  前往考试中心模考一场
                </button>
              </div>
            </div>

            <!-- Tag Mastery -->
            <div
              class="space-y-2.5 rounded-xl border p-4"
              style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
            >
              <div class="text-xs font-semibold" style="color: var(--text-primary)">
                高频考点掌握度（点击直达专项练习）
              </div>

              <div v-if="stats.tagMastery.length > 0" class="max-h-40 space-y-2 overflow-y-auto pr-1">
                <button
                  v-for="tm in stats.tagMastery"
                  :key="tm.tag"
                  type="button"
                  class="block w-full rounded-lg border px-2.5 py-1.5 text-left transition-colors hover:border-[var(--accent-border)]"
                  style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
                  @click="
                    emit('close');
                    emit('practiceTag', tm.tag);
                  "
                >
                  <div class="flex items-center justify-between gap-2 text-[11px]">
                    <span class="truncate font-medium" style="color: var(--text-primary)">
                      # {{ formatTagLeaf(tm.tag) }}
                    </span>
                    <span class="tabular-nums shrink-0" style="color: var(--text-muted)">
                      已刷 {{ tm.answered }}/{{ tm.total }} · 掌握 {{ tm.accuracy }}%
                    </span>
                  </div>
                  <div class="mt-1 h-1.5 w-full overflow-hidden rounded-full" style="background-color: var(--bg-subtle)">
                    <div
                      class="h-full rounded-full transition-all"
                      :style="{
                        width: `${Math.min(100, Math.max(4, tm.accuracy))}%`,
                        backgroundColor: barColor(tm.accuracy),
                      }"
                    />
                  </div>
                </button>
              </div>
              <div v-else class="py-10 text-center text-xs" style="color: var(--text-muted)">
                开始刷题后将自动统计各知识点正确率
              </div>
            </div>
          </div>
        </div>

        <div v-else class="flex items-center justify-center py-16 text-xs" style="color: var(--text-muted)">
          正在加载备考统计数据...
        </div>
      </div>
    </div>
  </Teleport>
</template>
