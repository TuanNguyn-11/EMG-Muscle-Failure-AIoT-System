import { describe, expect, it } from 'vitest';
import { navItems, parseHash, resolve, type Session } from '../../src/router';

const guest: Session = { state: 'guest' };
const student: Session = { state: 'user', role: 'student' };
const coach: Session = { state: 'user', role: 'coach' };
const pending: Session = { state: 'needsProfile' };

describe('parseHash', () => {
  it('tách trang, tham số và next', () => {
    expect(parseHash('#/history/w1')).toEqual({ page: 'history', param: 'w1' });
    expect(parseHash('#/login?next=goals')).toEqual({ page: 'login', next: 'goals' });
    expect(parseHash('')).toEqual({ page: '' });
    expect(parseHash('#/history/w1?u=s1')).toEqual({ page: 'history', param: 'w1', u: 's1' });
    expect(resolve('#/goals?u=s1', { state: 'user', role: 'coach' })).toEqual({ page: 'goals' });
  });
});

describe('resolve', () => {
  it('đang tải thì chờ', () => expect(resolve('#/home', { state: 'loading' })).toEqual({ page: 'loading' }));

  it('khách: xem được giới thiệu, hướng dẫn, đăng nhập; trang khác chuyển sang đăng nhập kèm next', () => {
    expect(resolve('#/about', guest)).toEqual({ page: 'about' });
    expect(resolve('#/guide', guest)).toEqual({ page: 'guide' });
    expect(resolve('#/reset', guest)).toEqual({ page: 'reset' });
    expect(resolve('#/reset', pending)).toEqual({ page: 'reset' });
    expect(resolve('#/login', guest)).toEqual({ page: 'login' });
    expect(resolve('#/monitor', guest)).toEqual({ redirect: '#/login?next=monitor' });
    expect(resolve('', guest)).toEqual({ redirect: '#/about' });
    expect(resolve('#/xyz', guest)).toEqual({ redirect: '#/about' });
  });

  it('chưa có hồ sơ: chỉ trang hoàn tất hồ sơ (và trang công khai)', () => {
    expect(resolve('#/home', pending)).toEqual({ redirect: '#/onboarding' });
    expect(resolve('#/onboarding', pending)).toEqual({ page: 'onboarding' });
    expect(resolve('#/guide', pending)).toEqual({ page: 'guide' });
  });

  it('đã đăng nhập: vào trang thành viên; đăng nhập/onboarding/trang lạ về trang chủ', () => {
    expect(resolve('#/history/w1', student)).toEqual({ page: 'history', param: 'w1' });
    expect(resolve('#/login', student)).toEqual({ redirect: '#/home' });
    expect(resolve('#/onboarding', student)).toEqual({ redirect: '#/home' });
    expect(resolve('', student)).toEqual({ redirect: '#/home' });
    expect(resolve('#/login?next=monitor', student)).toEqual({ redirect: '#/monitor' });
    expect(resolve('#/login?next=xyz', student)).toEqual({ redirect: '#/home' });
  });

  it('tab Học viên chỉ dành cho HLV', () => {
    expect(resolve('#/students', student)).toEqual({ redirect: '#/home' });
    expect(resolve('#/students', coach)).toEqual({ page: 'students' });
  });
});

describe('navItems', () => {
  it('HLV có thêm tab Học viên, học viên thì không', () => {
    expect(navItems(coach).map((i) => i.page)).toContain('students');
    expect(navItems(student).map((i) => i.page)).not.toContain('students');
    expect(navItems(guest).map((i) => i.page)).toEqual(['about', 'guide']);
  });
});
