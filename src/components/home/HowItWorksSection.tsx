import React from 'react';
import { ArrowRight, Lightbulb, Route, CheckCircle2 } from 'lucide-react';
import { useI18n } from '@/i18n';

export const HowItWorksSection = () => {
  const { t } = useI18n();
  const icons = [Lightbulb, Route, CheckCircle2];
  const images = [
    "/images/how-step-choose-topic.jpg",
    "/images/how-step-generate-path.jpg",
    "/images/how-step-learn-progress.jpg",
  ];
  const steps = t.howItWorks.steps.map((step, index) => ({
    number: `0${index + 1}`,
    icon: icons[index],
    image: images[index],
    ...step,
  }));

  return (
    <div className="py-32 px-6 bg-gradient-to-b from-white via-[#1E4B8C]/5 to-white relative overflow-hidden">
      <div className="absolute top-0 right-0 w-96 h-96 bg-[#1E4B8C]/10 rounded-full filter blur-3xl" />
      <div className="absolute bottom-0 left-0 w-96 h-96 bg-[#4FA3D9]/10 rounded-full filter blur-3xl" />

      <div className="max-w-7xl mx-auto relative z-10">
        <div className="text-center mb-20">
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white shadow-lg mb-6">
            <Route className="w-4 h-4 text-[#1E4B8C]" />
            <span className="text-sm font-medium text-[#1E4B8C]">{t.howItWorks.badge}</span>
          </div>
          <h2 className="text-4xl md:text-5xl font-bold mb-6">
            <span className="text-gradient">{t.howItWorks.title}</span>
          </h2>
          <p className="text-xl text-[#0b0c18]/70 max-w-3xl mx-auto font-light">
            {t.howItWorks.subtitle}
          </p>
        </div>

        <div className="space-y-24">
          {steps.map((step, index) => (
            <div key={index} className={`flex flex-col ${index % 2 === 0 ? 'lg:flex-row' : 'lg:flex-row-reverse'} gap-12 items-center`}>
              <div className="flex-1">
                <div className="flex items-center gap-4 mb-6">
                  <div className="text-6xl font-bold text-[#1E4B8C]/20">{step.number}</div>
                  <div className="inline-flex p-3 rounded-2xl brand-gradient">
                    <step.icon className="w-6 h-6 text-white" />
                  </div>
                </div>
                <h3 className="text-3xl font-bold mb-4 text-[#0b0c18]">{step.title}</h3>
                <p className="text-lg text-[#0b0c18]/70 font-light leading-relaxed mb-6">
                  {step.description}
                </p>
                {index < steps.length - 1 && (
                  <div className="flex items-center gap-2 text-[#1E4B8C] font-medium">
                    <span>{t.howItWorks.nextStep}</span>
                    <ArrowRight className="w-5 h-5" />
                  </div>
                )}
              </div>
              <div className="flex-1 relative overflow-hidden rounded-3xl shadow-2xl bg-white">
                <img
                  src={step.image}
                  alt={step.title}
                  className="w-full h-full object-cover aspect-[4/3]"
                  loading="lazy"
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default HowItWorksSection;
