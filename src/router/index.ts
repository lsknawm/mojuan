import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: () => import('@/views/AuthView.vue'), meta: { public: true } },
    { path: '/', name: 'home', component: () => import('@/views/HomeView.vue') },
    { path: '/practice', name: 'practice', component: () => import('@/views/PracticeView.vue') },
    { path: '/exams', name: 'exams', component: () => import('@/views/ExamCenterView.vue') },
    { path: '/exams/:id', name: 'exam-take', component: () => import('@/views/ExamTakeView.vue') },
    { path: '/wrong-book', name: 'wrong-book', component: () => import('@/views/WrongBookView.vue') },
    { path: '/collections', name: 'collections', component: () => import('@/views/CollectionsView.vue') },
    { path: '/manage', name: 'manage', component: () => import('@/views/ManageQuestionsView.vue') },
    { path: '/settings', name: 'settings', component: () => import('@/views/SettingsView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

router.beforeEach(async (to) => {
  const authStore = useAuthStore();
  if (!authStore.authReady) {
    await authStore.initAuth();
  }
  const isPublic = Boolean(to.meta?.public);
  if (!authStore.isAuthenticated && !isPublic) {
    return { path: '/login', query: to.fullPath !== '/' ? { redirect: to.fullPath } : undefined };
  }
  if (authStore.isAuthenticated && to.path === '/login') {
    return { path: '/' };
  }
  return true;
});

export default router;
