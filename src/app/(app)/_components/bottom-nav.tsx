'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  CalendarCheck,
  FileText,
  ListMusic,
  Mic,
  User,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useT } from '@/hooks/useT';

type NavItem = {
  href: string;
  labelKey: string;
  icon: typeof Mic;
  matches: (path: string) => boolean;
};

const startsWith = (prefix: string) => (p: string) =>
  p === prefix || p.startsWith(prefix + '/');

const ITEMS: NavItem[] = [
  {
    href: '/daily',
    labelKey: 'nav.practice',
    icon: CalendarCheck,
    matches: startsWith('/daily'),
  },
  {
    href: '/practice',
    labelKey: 'nav.record',
    icon: Mic,
    matches: startsWith('/practice'),
  },
  {
    href: '/scripts',
    labelKey: 'nav.scripts',
    icon: FileText,
    // /collections is reached from the scripts header, so it lights up the
    // same tab.
    matches: (p) => startsWith('/scripts')(p) || startsWith('/collections')(p),
  },
  {
    href: '/recordings',
    labelKey: 'nav.recordings',
    icon: ListMusic,
    matches: startsWith('/recordings'),
  },
  {
    href: '/me',
    labelKey: 'nav.me',
    icon: User,
    matches: startsWith('/me'),
  },
];

export function BottomNav() {
  const pathname = usePathname();
  const { t } = useT();

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-50 bg-zinc-900/95 backdrop-blur-lg border-t border-white/[0.06]"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="flex items-center justify-around h-16 max-w-lg mx-auto">
        {ITEMS.map(({ href, labelKey, icon: Icon, matches }) => {
          const isActive = matches(pathname);

          return (
            <Link
              key={href}
              href={href}
              className={cn(
                'flex flex-col items-center justify-center flex-1 h-full gap-0.5 transition-colors relative',
                isActive ? 'text-white' : 'text-zinc-500',
              )}
            >
              <Icon className={cn('w-5 h-5', isActive && 'text-rose-400')} />
              <span
                className={cn('text-[10px] font-medium', isActive && 'text-rose-400')}
              >
                {t(labelKey)}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
