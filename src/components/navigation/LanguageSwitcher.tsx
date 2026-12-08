import { useI18n, type Locale } from '@/i18n';
import { cn } from '@/lib/utils';

export function LanguageSwitcher({ className }: { className?: string }) {
  const { locale, setLocale, t } = useI18n();

  const options: { value: Locale; label: string }[] = [
    { value: 'zh', label: t.common.chinese },
    { value: 'en', label: t.common.english },
  ];

  return (
    <div
      className={cn(
        'inline-flex items-center rounded-full border border-border bg-white/80 p-0.5 text-xs font-medium shadow-sm',
        className
      )}
      role="group"
      aria-label={t.common.language}
    >
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => setLocale(opt.value)}
          className={cn(
            'rounded-full px-2.5 py-1 transition-colors',
            locale === opt.value
              ? 'bg-primary text-primary-foreground shadow'
              : 'text-foreground/60 hover:text-foreground'
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
