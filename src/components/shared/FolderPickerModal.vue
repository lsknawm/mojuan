<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Check, Folder, FolderPlus, Home, X } from 'lucide-vue-next';
import { isDescendantFolder, useSettingsStore } from '@/stores/settings';
import { useBanksStore } from '@/stores/banks';
import { flattenFolderTree } from '@/utils/bankDrive';

const props = defineProps<{
  open: boolean;
  title?: string;
  selectedBankCount: number;
  selectedFolderIds: string[];
  currentFolderId?: string | null;
}>();

const emit = defineEmits<{
  close: [];
  confirm: [targetFolderId: string | null];
}>();

const settingsStore = useSettingsStore();
const banksStore = useBanksStore();

const pickedTarget = ref<string | null>(null);
const creatingSubfolder = ref(false);
const newSubfolderName = ref('');

const disabledFolderIds = computed(() => {
  const disabled = new Set<string>();
  const folders = settingsStore.bankFolders;
  for (const selFid of props.selectedFolderIds) {
    disabled.add(selFid);
    for (const f of folders) {
      if (isDescendantFolder(folders, f.id, selFid)) {
        disabled.add(f.id);
      }
    }
  }
  return disabled;
});

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    creatingSubfolder.value = false;
    newSubfolderName.value = '';
    const initial = props.currentFolderId ?? null;
    if (initial && disabledFolderIds.value.has(initial)) {
      pickedTarget.value = null;
    } else {
      pickedTarget.value = initial;
    }
  },
  { immediate: true },
);

const treeNodes = computed(() => flattenFolderTree(settingsStore.bankFolders));

const directBankCounts = computed(() => {
  const map = new Map<string | null, number>();
  const folderSet = new Set(settingsStore.bankFolders.map((f) => f.id));
  for (const b of banksStore.banks) {
    const raw = settingsStore.bankFolderMap[b.id];
    const key = raw && folderSet.has(raw) ? raw : null;
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return map;
});

async function handleCreateQuickFolder() {
  const name = newSubfolderName.value.trim();
  if (!name) return;
  const parentId =
    pickedTarget.value && !disabledFolderIds.value.has(pickedTarget.value)
      ? pickedTarget.value
      : null;
  const created = await settingsStore.createBankFolder(name, '#2563EB', parentId);
  pickedTarget.value = created.id;
  newSubfolderName.value = '';
  creatingSubfolder.value = false;
}

function submitMove() {
  if (pickedTarget.value && disabledFolderIds.value.has(pickedTarget.value)) return;
  emit('confirm', pickedTarget.value);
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
        class="surface-card flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden"
        style="box-shadow: var(--shadow-lg)"
        data-testid="folder-picker-modal"
      >
        <!-- Header -->
        <div
          class="flex items-center justify-between border-b px-5 py-3.5"
          style="border-color: var(--border-subtle)"
        >
          <div>
            <h2 class="text-base font-semibold" style="color: var(--text-primary)">
              {{ title || '移动到目标文件夹' }}
            </h2>
            <p class="mt-0.5 text-[11px]" style="color: var(--text-muted)">
              将移动
              <span v-if="selectedBankCount > 0">{{ selectedBankCount }} 个题库</span>
              <span v-if="selectedBankCount > 0 && selectedFolderIds.length > 0">、</span>
              <span v-if="selectedFolderIds.length > 0">{{ selectedFolderIds.length }} 个文件夹</span>
            </p>
          </div>
          <button
            type="button"
            class="rounded-md p-1 opacity-70 hover:opacity-100"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Tree List -->
        <div class="flex-1 space-y-1 overflow-y-auto p-3">
          <!-- Root Option -->
          <button
            type="button"
            data-testid="picker-folder-root"
            class="flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left text-sm transition-colors"
            :style="{
              backgroundColor: pickedTarget === null ? 'var(--accent-soft)' : 'var(--bg-canvas)',
              borderColor: pickedTarget === null ? 'var(--accent)' : 'var(--border-subtle)',
              color: pickedTarget === null ? 'var(--accent)' : 'var(--text-primary)',
            }"
            @click="pickedTarget = null"
          >
            <span class="flex items-center gap-2 font-medium">
              <Home class="h-4 w-4 shrink-0" />
              <span>全部题库（根目录）</span>
            </span>
            <span class="flex items-center gap-2">
              <span class="tabular-nums text-xs" style="color: var(--text-muted)">
                {{ directBankCounts.get(null) ?? 0 }} 题库
              </span>
              <Check v-if="pickedTarget === null" class="h-4 w-4" />
            </span>
          </button>

          <!-- Nested Folders -->
          <button
            v-for="node in treeNodes"
            :key="node.folder.id"
            type="button"
            :data-testid="`picker-folder-${node.folder.id}`"
            :disabled="disabledFolderIds.has(node.folder.id)"
            :title="
              disabledFolderIds.has(node.folder.id) ? '不能移动到自身或子文件夹' : node.folder.name
            "
            class="flex w-full items-center justify-between rounded-xl border py-2.5 pr-3 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40"
            :style="{
              paddingLeft: `${12 + node.depth * 18}px`,
              backgroundColor:
                pickedTarget === node.folder.id ? 'var(--accent-soft)' : 'var(--bg-canvas)',
              borderColor:
                pickedTarget === node.folder.id ? 'var(--accent)' : 'var(--border-subtle)',
              color: pickedTarget === node.folder.id ? 'var(--accent)' : 'var(--text-primary)',
            }"
            @click="pickedTarget = node.folder.id"
          >
            <span class="flex min-w-0 items-center gap-2 font-medium">
              <Folder
                class="h-4 w-4 shrink-0"
                :style="{ color: node.folder.color || '#2563EB' }"
                :fill="node.folder.color || '#2563EB'"
                fill-opacity="0.22"
              />
              <span class="truncate">{{ node.folder.name }}</span>
            </span>
            <span class="flex shrink-0 items-center gap-2 pl-2">
              <span class="tabular-nums text-xs" style="color: var(--text-muted)">
                {{ directBankCounts.get(node.folder.id) ?? 0 }} 题库
              </span>
              <Check v-if="pickedTarget === node.folder.id" class="h-4 w-4" />
            </span>
          </button>

          <!-- Quick Subfolder Creation -->
          <div class="pt-2">
            <button
              v-if="!creatingSubfolder"
              type="button"
              data-testid="btn-picker-new-folder"
              class="inline-flex items-center gap-1.5 rounded-lg border border-dashed px-3 py-2 text-xs font-medium transition-colors"
              style="
                border-color: var(--border-strong);
                color: var(--text-secondary);
              "
              @click="creatingSubfolder = true"
            >
              <FolderPlus class="h-3.5 w-3.5" style="color: var(--accent)" />
              <span>在当前选中位置新建文件夹</span>
            </button>
            <form
              v-else
              class="flex items-center gap-2 rounded-xl border p-2"
              style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
              @submit.prevent="handleCreateQuickFolder"
            >
              <input
                v-model="newSubfolderName"
                type="text"
                data-testid="picker-new-folder-input"
                placeholder="输入新文件夹名称..."
                class="h-8 min-w-0 flex-1 rounded-md border px-2.5 text-xs outline-none"
                style="
                  background-color: var(--bg-surface);
                  border-color: var(--border-subtle);
                  color: var(--text-primary);
                "
              />
              <button
                type="submit"
                data-testid="btn-picker-create-confirm"
                class="h-8 shrink-0 rounded-md px-3 text-xs font-medium text-white"
                style="background-color: var(--accent)"
              >
                创建
              </button>
              <button
                type="button"
                class="h-8 shrink-0 rounded-md border px-2 text-xs"
                style="border-color: var(--border-subtle); color: var(--text-muted)"
                @click="creatingSubfolder = false"
              >
                取消
              </button>
            </form>
          </div>
        </div>

        <!-- Footer -->
        <div
          class="flex items-center justify-end gap-2 border-t px-5 py-3"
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
            type="button"
            data-testid="btn-confirm-move-folder"
            class="h-9 rounded-lg px-4 text-sm font-medium text-white"
            style="background-color: var(--accent)"
            @click="submitMove"
          >
            移动到此处
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
