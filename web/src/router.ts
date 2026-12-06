// Quyết định trang nào được hiển thị theo hash và trạng thái đăng nhập. Hàm thuần — có unit test.

export type Role = 'student' | 'coach';
export type Session =
  | { state: 'loading' }
  | { state: 'guest' }
  | { state: 'needsProfile' } // đã đăng nhập (vd. Google lần đầu) nhưng chưa có hồ sơ/vai trò
  | { state: 'user'; role: Role };

export type Page =
  | 'loading' | 'about' | 'guide' | 'login' | 'onboarding' | 'reset'
  | 'home' | 'monitor' | 'history' | 'goals' | 'students' | 'settings';

const PUBLIC: Page[] = ['about', 'guide', 'reset']; // reset: mở từ link email, có thể chưa đăng nhập
const GUEST_ONLY: Page[] = ['login'];
const MEMBER: Page[] = ['home', 'monitor', 'history', 'goals', 'settings'];
const COACH_ONLY: Page[] = ['students'];
const ALL = new Set<string>([...PUBLIC, ...GUEST_ONLY, 'onboarding', ...MEMBER, ...COACH_ONLY]);

/** '#/history/abc?u=x' → { page: 'history', param: 'abc', u: 'x' }; '#/login?next=goals' → { page: 'login', next: 'goals' } */
export function parseHash(hash: string): { page: string; param?: string; next?: string; u?: string } {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const [page = '', param] = path.split('/');
  const q = new URLSearchParams(query);
  const next = q.get('next') ?? undefined;
  const u = q.get('u') ?? undefined; // HLV xem dữ liệu học viên (luật bảo mật mới là chốt chặn thật)
  return { page, ...(param && { param }), ...(next && { next }), ...(u && { u }) };
}

export type Resolved = { page: Page; param?: string } | { redirect: string };

export function resolve(hash: string, s: Session): Resolved {
  if (s.state === 'loading') return { page: 'loading' };
  const { page, param, next } = parseHash(hash);
  const known = ALL.has(page) ? (page as Page) : null;
  const ok = (p: Page): Resolved => (param ? { page: p, param } : { page: p });

  if (known && PUBLIC.includes(known)) return ok(known);

  if (s.state === 'guest') {
    if (known === 'login') return ok('login');
    return { redirect: known && known !== 'onboarding' ? `#/login?next=${known}` : '#/about' };
  }
  if (s.state === 'needsProfile') return known === 'onboarding' ? ok('onboarding') : { redirect: '#/onboarding' };

  // vừa đăng nhập từ trang login?next=x ⇒ về x nếu được phép
  if (known === 'login' && next && next !== 'login' && ALL.has(next)) return { redirect: `#/${next}` };
  if (!known || known === 'login' || known === 'onboarding') return { redirect: '#/home' };
  if (COACH_ONLY.includes(known) && s.role !== 'coach') return { redirect: '#/home' };
  return ok(known);
}

export type NavItem = { page: Page; label: string };

/** Các tab trên thanh điều hướng theo trạng thái. */
export function navItems(s: Session): NavItem[] {
  if (s.state === 'user') {
    return [
      { page: 'home', label: 'Trang chủ' },
      { page: 'monitor', label: 'Giám sát' },
      { page: 'history', label: 'Lịch sử' },
      { page: 'goals', label: 'Mục tiêu' },
      ...(s.role === 'coach' ? [{ page: 'students' as Page, label: 'Học viên' }] : []),
      { page: 'guide', label: 'Hướng dẫn' },
      { page: 'settings', label: 'Cài đặt' },
    ];
  }
  if (s.state === 'guest') return [{ page: 'about', label: 'Giới thiệu' }, { page: 'guide', label: 'Hướng dẫn' }];
  return [];
}
