import { createRouter, createWebHistory } from 'vue-router';
import AuthView from '@/views/AuthView.vue';
import HomeView from '@/views/HomeView.vue';
import PracticeView from '@/views/PracticeView.vue';
import ExamCenterView from '@/views/ExamCenterView.vue';
import ExamTakeView from '@/views/ExamTakeView.vue';
import WrongBookView from '@/views/WrongBookView.vue';
import CollectionsView from '@/views/CollectionsView.vue';
import ManageQuestionsView from '@/views/ManageQuestionsView.vue';
import SettingsView from '@/views/SettingsView.vue';
import { useAuthStore } from '@/stores/auth';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: AuthView, meta: { public: true } },
    { path: '/', name: 'home', component: HomeView },
    { path: '/practice', name: 'practice', component: PracticeView },
    { path: '/exams', name: 'exams', component: ExamCenterView },
    { path: '/exams/:id', name: 'exam-take', component: ExamTakeView },
    { path: '/wrong-book', name: 'wrong-book', component: WrongBookView },
    { path: '/collections', name: 'collections', component: CollectionsView },
    { path: '/manage', name: 'manage', component: ManageQuestionsView },
    { path: '/settings', name: 'settings', component: SettingsView },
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
