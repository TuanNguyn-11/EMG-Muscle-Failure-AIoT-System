// Khung SPA: thanh tab, chọn trang theo hash + trạng thái đăng nhập, menu người dùng.
import { showMonitor, showV8History } from './v8Team';
import { logout } from './account';
import { initAuthPages } from './authPage';
import { showGoals } from './goalsPage';
import { showHistory } from './history';
import { showHome } from './homePage';
import { routeActionLink, showReset } from './resetPage';
import { showSettings } from './settings';
import { navItems, parseHash, resolve, type Page } from './router';
import { getProfile, getSession, getUser, onSessionChange } from './session';
import { showStudents, studentName } from './studentsPage';
import './styles.css';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const nav = $('nav');
const userMenu = $('user-menu');
const loginLink = $<HTMLAnchorElement>('login-link');

const TITLES: Record<Page, string> = {
  loading: 'Đang tải', about: 'Giới thiệu', guide: 'Hướng dẫn sử dụng', login: 'Đăng nhập', onboarding: 'Hoàn tất hồ sơ', reset: 'Đặt lại mật khẩu',
  home: 'Trang chủ', monitor: 'Giám sát', history: 'Lịch sử', goals: 'Mục tiêu', students: 'Học viên', settings: 'Cài đặt',
};


let shown: Page | null = null;

function render() {
  const session = getSession();
  const r = resolve(location.hash, session);
  if ('redirect' in r) {
    location.replace(r.redirect); // replace: nút Back không quay lại trang bị chặn
    return;
  }
  const page = r.page;
  document.querySelectorAll<HTMLElement>('main[data-page]').forEach((el) => (el.hidden = el.dataset.page !== page));
  document.body.dataset.route = page; // không dùng data-page trên body: vòng trên sẽ ẩn nhầm cả body
  document.title = `${TITLES[page]} · EMG Muscle Failure`;
  // HLV xem học viên: #/history?u=… hoặc #/goals?u=… (người khác HLV thì bỏ qua u, xem dữ liệu của mình)
  const u = parseHash(location.hash).u;
  const viewing = session.state === 'user' && session.role === 'coach' && u && u !== getUser()?.uid && (page === 'history' || page === 'goals') ? u : undefined;
  $('viewing').hidden = !viewing;
  if (viewing) {
    $<HTMLAnchorElement>('viewing-history').href = `#/history?u=${viewing}`;
    $<HTMLAnchorElement>('viewing-goals').href = `#/goals?u=${viewing}`;
    void studentName(viewing).then((n) => ($('viewing-name').textContent = n));
  }
  showMonitor(page === 'monitor', session.state === 'user' ? getUser()?.uid : undefined);
  showV8History(page === 'history' && !r.param ? viewing ?? getUser()?.uid : undefined);
  if (page === 'history') showHistory(r.param, viewing);
  if (page === 'goals') showGoals(viewing);
  if (page === 'students') showStudents();
  if (page === 'home') showHome();
  if (page === 'reset') showReset();
  if (page === 'settings' && shown !== 'settings') showSettings(); // chỉ khi mới mở tab: không ghi đè chữ đang gõ

  nav.replaceChildren(
    ...navItems(session).map(({ page: p, label }) => {
      const a = document.createElement('a');
      a.href = `#/${p}`;
      a.textContent = label;
      if (p === (viewing ? 'students' : page)) a.setAttribute('aria-current', 'page');
      return a;
    }),
  );

  const profile = getProfile();
  userMenu.hidden = session.state !== 'user' && session.state !== 'needsProfile';
  $('user-name').textContent = profile?.name ?? '';
  $('user-role').textContent = profile ? (profile.role === 'coach' ? 'HLV' : 'Học viên') : '';
  $('user-role').hidden = !profile;
  loginLink.hidden = session.state !== 'guest' || page === 'login';

  if (shown !== page) {
    shown = page;
    // đưa focus tới tiêu đề trang mới cho người dùng bàn phím/đọc màn hình (bỏ qua lần đầu tải trang)
    if (page !== 'loading') {
      const titles = document.querySelectorAll<HTMLElement>(`main[data-page="${page}"] .page-title`);
      [...titles].find((t) => t.offsetParent !== null)?.focus({ preventScroll: true }); // trang có nhiều khối: chọn tiêu đề đang hiện
    }
  }
}

$('logout').addEventListener('click', () => void logout());
// Mục lục Hướng dẫn: hash dùng cho router nên chỉ cuộn tới mục, không đổi địa chỉ
document.querySelector('.guide-toc')!.addEventListener('click', (e) => {
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#g-"]');
  if (!a) return;
  e.preventDefault();
  const sec = document.getElementById(a.getAttribute('href')!.slice(1));
  sec?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  sec?.focus({ preventScroll: true });
});
window.addEventListener('hashchange', render);
onSessionChange(render);
initAuthPages();
routeActionLink(); // link "đặt lại mật khẩu" trong email mở web với ?mode=resetPassword
render();
