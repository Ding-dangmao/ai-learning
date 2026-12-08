import React, { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  BarChart3,
  BookOpen,
  Bot,
  Boxes,
  Building2,
  Code2,
  FolderKanban,
  HeartHandshake,
  Landmark,
  Megaphone,
  Target,
  Truck,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import { useLearningCommandStore } from '@/store/learningCommandStore';
import VideoBackground from '@/components/common/VideoBackground';
import { TrendingWidget } from '@/components/home/TrendingWidget';
import { useI18n } from '@/i18n';

const TOPIC_ICONS: LucideIcon[] = [
  BarChart3, // 数据分析与 BI
  Bot, // AI 与自动化
  Code2, // 应用开发
  Landmark, // 财务与 FP&A
  Megaphone, // 营销分析
  Target, // 销售运营
  Boxes, // 产品管理
  FolderKanban, // 项目管理
  HeartHandshake, // 客户成功
  Truck, // 供应链与运营
  UsersRound, // 人力分析
  Building2, // 行业洞察
];

export const TopicsSection = () => {
  const { t } = useI18n();
  const [customTopic, setCustomTopic] = useState('');

  const topics = useMemo(() => {
    const accents = [
      { color: 'text-[#1E4B8C]', bg: 'bg-[#1E4B8C]/10' },
      { color: 'text-[#4FA3D9]', bg: 'bg-[#4FA3D9]/10' },
      { color: 'text-[#F26A1B]', bg: 'bg-[#F26A1B]/10' },
    ];
    return t.topics.items.map((item, i) => ({
      ...item,
      color: accents[i % accents.length].color,
      bgColor: accents[i % accents.length].bg,
      Icon: TOPIC_ICONS[i % TOPIC_ICONS.length],
    }));
  }, [t]);

  const { openWidget, setInput } = useLearningCommandStore();

  const startTopic = (topic: string) => {
    const trimmed = topic.trim();
    if (!trimmed) return;
    setInput(trimmed);
    openWidget();
  };

  return (
  <div className="py-16 sm:py-24 md:py-32 px-4 sm:px-6 bg-gradient-to-b from-white to-white">
      <div className="max-w-7xl mx-auto">
        <div className="text-center mb-20">
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full brand-gradient-light mb-6">
            <BookOpen className="w-4 h-4 text-[#1E4B8C]" />
            <span className="text-sm font-medium text-[#1E4B8C]">{t.topics.badge}</span>
          </div>
          <h2 className="text-4xl md:text-5xl lg:text-6xl font-bold mb-2">
            <span className="text-[#0b0c18]">{t.topics.titleLine1}</span>
          </h2>
          <h2 className="text-4xl md:text-5xl lg:text-6xl font-bold mb-8">
            <span className="text-gradient">{t.topics.titleLine2}</span>
          </h2>
          <p className="text-xl text-[#0b0c18]/70 max-w-3xl mx-auto font-light">
            {t.topics.subtitle}
          </p>

          <form
            onSubmit={(e) => { e.preventDefault(); startTopic(customTopic); }}
            className="mt-8 max-w-xl mx-auto flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
          >
            <input
              type="text"
              value={customTopic}
              onChange={(e) => setCustomTopic(e.target.value)}
              placeholder={t.topics.placeholder}
              className="w-full sm:flex-1 px-4 py-3 rounded-xl border border-border focus:outline-none focus:ring-2 focus:ring-[#1E4B8C] bg-white text-[#0b0c18]"
            />
            <Button type="submit" className="w-full sm:w-auto brand-gradient text-white px-6">{t.common.start}</Button>
          </form>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          <div className="lg:col-span-3 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            <VideoBackground
              videoSrc="/videos/node-network-alt.mp4"
              imageSrc="/images/node-network-alt.png"
              className="group col-span-1 sm:col-span-2 md:col-span-2 sm:row-span-2 rounded-2xl overflow-hidden shadow-lg min-w-0"
              overlayClassName="brand-gradient opacity-20"
            >
              <div className="absolute inset-0 p-6 flex items-end">
                <div className="bg-white/80 backdrop-blur-sm rounded-xl px-4 py-3">
                  <div className="text-sm font-medium text-[#1E4B8C]">{t.topics.inspiration}</div>
                  <div className="text-[#0b0c18] font-semibold">{t.topics.inspirationDesc}</div>
                </div>
              </div>
            </VideoBackground>

            {topics.map((topic, index) => {
              const Icon = topic.Icon;
              return (
              <div
                key={index}
                onClick={() => startTopic(topic.title)}
                className="group relative bg-white p-6 rounded-2xl border border-border hover:shadow-xl transition-all duration-300 cursor-pointer animate-fade-up"
                style={{ animationDelay: `${index * 0.05}s` }}
              >
                <div className={`inline-flex p-3 rounded-xl ${topic.bgColor} mb-4 group-hover:scale-110 transition-transform`}>
                  <Icon className={`h-6 w-6 ${topic.color}`} strokeWidth={2} aria-hidden />
                </div>
                <h3 className="text-lg font-semibold text-[#0b0c18] mb-2">
                  {topic.title}
                </h3>
                <p className="text-sm text-[#0b0c18]/70 font-light">
                  {topic.description}
                </p>
                <div className="absolute inset-0 rounded-2xl brand-gradient-light opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none" />
              </div>
              );
            })}
          </div>

          <div className="lg:col-span-1">
            <TrendingWidget limit={5} />
          </div>
        </div>

        <div className="text-center mt-16 animate-fade-up" style={{ animationDelay: '0.8s' }}>
          <p className="text-[#0b0c18]/70 mb-6 text-lg font-light">
            {t.topics.cantFind}
          </p>
          <Button onClick={() => startTopic(customTopic || t.topics.items[0].title)} size="lg" className="brand-gradient text-white border-0 px-8 shadow-lg hover:opacity-90 transition-opacity">
            {t.topics.startJourney}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default TopicsSection;
