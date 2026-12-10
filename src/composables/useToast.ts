import { ref } from 'vue';

export interface ToastItem {
  id: number;
  message: string;
  kind: 'info' | 'success' | 'warning' | 'error';
}

const toasts = ref<ToastItem[]>([]);
let seedId = 1;

export function useToast() {
  function show(message: string, kind: ToastItem['kind'] = 'info', duration = 2400) {
    const id = seedId++;
    toasts.value.push({ id, message, kind });
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        dismiss(id);
      }, duration);
    }
  }

  function dismiss(id: number) {
    toasts.value = toasts.value.filter((t) => t.id !== id);
  }

  return {
    toasts,
    show,
    dismiss,
    success: (msg: string) => show(msg, 'success'),
    info: (msg: string) => show(msg, 'info'),
    warning: (msg: string) => show(msg, 'warning'),
    error: (msg: string) => show(msg, 'error', 3400),
  };
}
