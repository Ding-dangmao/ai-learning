import React, { useMemo } from 'react';
import {
  Award,
  BarChart3,
  Gauge,
  Sparkles,
  Target,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useI18n } from '@/i18n';

const FEATURE_ICONS: LucideIcon[] = [
  Sparkles, // 自适应个性化
  Target, // 目标导向学习
  Gauge, // 加速进阶
  Users, // 社区支持
  BarChart3, // 学习分析
  Award, // 认证学习
];

const FEATURE_ACCENTS = [
  { color: 'text-[#1E4B8C]', bg: 'bg-[#1E4B8C]/10' },
  { color: 'text-[#4FA3D9]', bg: 'bg-[#4FA3D9]/10' },
  { color: 'text-[#F26A1B]', bg: 'bg-[#F26A1B]/10' },
];

export const FeaturesSection = () => {
  const { t } = useI18n();
  const features = useMemo(
    () =>
      t.features.items.map((item, index) => ({
        ...item,
        Icon: FEATURE_ICONS[index % FEATURE_ICONS.length],
        accent: FEATURE_ACCENTS[index % FEATURE_ACCENTS.length],
      })),
    [t],
  );

  return (
    <section className="py-20 px-6 bg-gradient-to-b from-white to-white relative overflow-hidden">
      <div className="absolute inset-0 opacity-5">
        <div className="absolute top-0 left-0 w-72 h-72 bg-[#1E4B8C] rounded-full filter blur-3xl" />
        <div className="absolute bottom-0 right-0 w-96 h-96 bg-[#4FA3D9] rounded-full filter blur-3xl" />
      </div>

      <div className="max-w-7xl mx-auto relative z-10">
        <div className="text-center mb-16">
          <h2 className="text-4xl md:text-5xl lg:text-6xl font-bold mb-6">
            <span className="text-[#0b0c18]">{t.features.titlePrefix}</span>{' '}
            <span className="text-gradient">{t.features.titleSuffix}</span>
          </h2>
          <p className="text-xl text-[#0b0c18]/70 max-w-3xl mx-auto">
            {t.features.subtitle}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {features.map((feature, index) => {
            const Icon = feature.Icon;
            return (
              <div
                key={index}
                className="group relative p-8 bg-white rounded-2xl shadow-lg hover:shadow-2xl transition-all duration-300 transform hover:-translate-y-2"
              >
                <div className="absolute inset-0 brand-gradient-light rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-300" />

                <div
                  className={`relative w-14 h-14 rounded-xl mb-6 shadow-sm flex items-center justify-center ${feature.accent.bg} group-hover:scale-110 transition-transform`}
                >
                  <Icon className={`w-7 h-7 ${feature.accent.color}`} strokeWidth={2} aria-hidden />
                </div>

                <h3 className="relative text-xl font-semibold text-[#0b0c18] mb-3">
                  {feature.title}
                </h3>
                <p className="relative text-[#0b0c18]/70 leading-relaxed">
                  {feature.description}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

export default FeaturesSection;
