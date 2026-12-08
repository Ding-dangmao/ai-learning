import React from 'react';
import { useI18n } from '@/i18n';

export const HomeFooter = () => {
  const { t } = useI18n();

  return (
    <footer className="border-t border-border/40">
      <div className="max-w-[2000px] mx-auto px-4 sm:px-6 py-8">
        <div className="flex flex-col md:flex-row justify-between items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold text-gradient">{t.footer.productName}</span>
          </div>
        </div>

        <div className="mt-8 text-center md:text-left">
          <p className="text-sm text-muted-foreground">
            {t.footer.license}
          </p>
          {/* Quiet foreshadow — only visible if you look for it */}
          <p
            className="mt-3 select-none font-mono text-[9px] tracking-[0.35em] text-muted-foreground/40"
            aria-hidden
          >
            REF · 0001 · SHELF ∞ · REV 03:17
          </p>
          <span
            aria-hidden
            className="mx-auto mt-2 block h-3 w-5 rounded-full opacity-[0.07] shadow-[0_0_12px_4px_currentColor] md:mx-0"
            style={{ color: "currentColor" }}
          />
        </div>
      </div>
    </footer>
  );
};

export default HomeFooter;
