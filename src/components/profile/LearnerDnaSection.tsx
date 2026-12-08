import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import type { LearnerDimensions, UserLearningProfile } from '@/hooks/personalization/useUserLearningProfile';
import { useI18n } from '@/i18n';
import {
  Brain,
  Compass,
  Flame,
  Layers,
  Sparkles,
  Target,
  TrendingUp,
  User,
  Zap,
} from 'lucide-react';

type ProfilePrefs = {
  learning_style?: string | null;
  preferred_pace?: string | null;
  default_content_style?: string | null;
  default_content_length?: string | null;
  default_content_complexity?: string | null;
  default_preferred_examples?: string | null;
  default_learning_approach?: string | null;
  default_code_language?: string | null;
};

type Props = {
  learningProfile: UserLearningProfile | null;
  dimensions: LearnerDimensions | null;
  confidence?: Record<string, number>;
  stale?: boolean;
  profileVersion?: number;
  /** Live profile defaults (content style setup) — fills declared prefs when DNA snapshot is stale. */
  profile?: ProfilePrefs | null;
};

function pct(n: number | null | undefined, scale = 100) {
  if (n == null || Number.isNaN(Number(n))) return 0;
  const v = Number(n);
  // values may already be 0–1 or 0–100
  return Math.max(0, Math.min(100, v <= 1 ? v * scale : v));
}

/** Mastery is 0–100; tiny fractions from bad snapshots should not Math.round to 0. */
function formatMasteryScore(n: number | null | undefined): string {
  if (n == null || Number.isNaN(Number(n))) return '—';
  const v = Number(n);
  const score = v > 0 && v <= 1 ? v * 100 : v;
  return `${Math.round(score)}`;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Prefer API label; never render raw step UUIDs / hashes in DNA chips. */
function formatMasteryLabel(m: any): string {
  const raw = String(m?.label || m?.knowledge_key || m || '').trim();
  if (!raw) return '未命名知识点';
  if (m?.label && !UUID_RE.test(String(m.label)) && !/^step:/i.test(String(m.label))) {
    return String(m.label);
  }
  const key = String(m?.knowledge_key || raw);
  if (UUID_RE.test(key) || /^step:[0-9a-f-]{36}$/i.test(key)) {
    return '章节掌握（待测评）';
  }
  return key
    .replace(/^skill:/i, '')
    .replace(/^concept:/i, '')
    .replace(/^domain:/i, '')
    .replace(/^step:/i, '')
    .replace(/[-_]/g, ' ')
    .trim() || '未命名知识点';
}

function MetricBar({
  label,
  valueLabel,
  value,
}: {
  label: string;
  valueLabel: string;
  value: number;
}) {
  return (
    <div>
      <div className="flex justify-between items-center mb-1.5">
        <span className="text-sm text-gray-600">{label}</span>
        <span className="text-sm font-semibold text-gray-900">{valueLabel}</span>
      </div>
      <Progress value={value} className="h-2" />
    </div>
  );
}

export function LearnerDnaSection({
  learningProfile,
  dimensions,
  confidence = {},
  stale = false,
  profileVersion = 1,
  profile = null,
}: Props) {
  const { t } = useI18n();
  const p = t.profile;
  const c = t.customize;

  if (!learningProfile && !dimensions) {
    return (
      <section className="rounded-2xl border border-dashed border-gray-200 bg-white p-8 text-center">
        <Brain className="w-10 h-10 text-brand-purple/40 mx-auto mb-3" />
        <h3 className="text-lg font-semibold text-gray-900 mb-1">{p.dnaTitle}</h3>
        <p className="text-sm text-gray-500 max-w-md mx-auto">{p.dnaEmpty}</p>
      </section>
    );
  }

  const dna = (dimensions?.learning_dna || {}) as Record<string, any>;
  const capability = (dimensions?.capability || {}) as Record<string, any>;
  const behavior = (dimensions?.behavior || {}) as Record<string, any>;
  const preference = (dimensions?.preference || {}) as Record<string, any>;
  const foundation = (dimensions?.foundation || {}) as Record<string, any>;
  const goals = (dimensions?.goals || {}) as Record<string, any>;
  const mastery = (dimensions?.mastery_summary || {}) as Record<string, any>;

  const independence = dna.independence ?? capability.independence;
  const persistence = dna.persistence ?? capability.persistence;
  const avgMastery = mastery.avg_mastery;
  const lowMastery = Array.isArray(mastery.low_mastery) ? mastery.low_mastery : [];
  const forgetting = Array.isArray(mastery.high_forgetting_risk)
    ? mastery.high_forgetting_risk
    : [];
  const activeGoals = Array.isArray(goals.active) ? goals.active : [];

  const declared = (preference?.declared || {}) as Record<string, any>;
  const foundationStyle = (foundation?.preferred_learning_style ||
    foundation?.content_style ||
    {}) as Record<string, any>;

  const declaredStyle =
    declared.learning_style ||
    foundationStyle.learning_style ||
    profile?.learning_style ||
    null;
  const declaredPace =
    declared.preferred_pace ||
    foundationStyle.preferred_pace ||
    profile?.preferred_pace ||
    null;

  const labelContentStyle = (v?: string | null) => {
    const map: Record<string, string> = {
      conversational: c.styleConversational,
      formal: c.styleFormal,
      technical: c.styleTechnical,
      storytelling: c.styleStorytelling,
      practical: c.stylePractical,
    };
    return v ? map[v] || v : null;
  };
  const labelLength = (v?: string | null) => {
    const map: Record<string, string> = {
      brief: c.lengthBrief,
      standard: c.lengthStandard,
      detailed: c.lengthDetailed,
      comprehensive: c.lengthComprehensive,
    };
    return v ? map[v] || v : null;
  };
  const labelComplexity = (v?: string | null) => {
    const map: Record<string, string> = {
      simplified: c.complexitySimplified,
      balanced: c.complexityBalanced,
      advanced: c.complexityAdvanced,
      expert: c.complexityExpert,
    };
    return v ? map[v] || v : null;
  };
  const labelExamples = (v?: string | null) => {
    const map: Record<string, string> = {
      "real-world": c.examplesRealWorld,
      theoretical: c.examplesTheoretical,
      "code-focused": c.examplesCode,
      "business-focused": c.examplesBusiness,
      mixed: c.examplesMixed,
    };
    return v ? map[v] || v : null;
  };
  const labelApproach = (v?: string | null) => {
    const map: Record<string, string> = {
      "hands-on": c.approachHandsOn,
      conceptual: c.approachConceptual,
      visual: c.approachVisual,
      analytical: c.approachAnalytical,
      balanced: c.approachBalanced,
    };
    return v ? map[v] || v : null;
  };
  const labelObserved = (v?: string | null) => {
    const map: Record<string, string> = {
      balanced: "均衡",
      text_deep_read: "深读文本",
      hands_on_code: "动手写代码",
      example_driven: "示例驱动",
      audio: "音频",
      visual: "视觉",
    };
    return v ? map[v] || v : null;
  };

  const contentStyle =
    declared.content_style ||
    foundationStyle.default_content_style ||
    foundation?.content_style?.default_content_style ||
    profile?.default_content_style ||
    null;
  const contentLength =
    declared.content_length ||
    foundation?.content_style?.default_content_length ||
    profile?.default_content_length ||
    null;
  const contentComplexity =
    declared.content_complexity ||
    foundation?.content_style?.default_content_complexity ||
    profile?.default_content_complexity ||
    null;
  const preferredExamples =
    declared.preferred_examples ||
    foundation?.content_style?.default_preferred_examples ||
    profile?.default_preferred_examples ||
    null;
  const learningApproach =
    declared.learning_approach ||
    foundation?.content_style?.default_learning_approach ||
    profile?.default_learning_approach ||
    null;

  const declaredChips = [
    labelContentStyle(contentStyle) && {
      key: "style",
      label: `${c.writingStyle}：${labelContentStyle(contentStyle)}`,
    },
    labelLength(contentLength) && {
      key: "length",
      label: `${c.contentLength}：${labelLength(contentLength)}`,
    },
    labelComplexity(contentComplexity) && {
      key: "complexity",
      label: `${c.complexityLevel}：${labelComplexity(contentComplexity)}`,
    },
    labelExamples(preferredExamples) && {
      key: "examples",
      label: `${c.exampleTypes}：${labelExamples(preferredExamples)}`,
    },
    labelApproach(learningApproach) && {
      key: "approach",
      label: `${c.learningApproach}：${labelApproach(learningApproach)}`,
    },
    declaredStyle && { key: "legacy-style", label: `${p.learningStyle}：${declaredStyle}` },
    declaredPace && { key: "pace", label: `${p.preferredPace}：${declaredPace}` },
  ].filter(Boolean) as Array<{ key: string; label: string }>;

  const observedSample = Number(preference?.observed?.sample_count || 0);
  const observedConf = Number(preference?.observed?.confidence || 0);
  const hasObservedSignal =
    observedSample > 0 &&
    observedConf > 0 &&
    Boolean(preference?.observed?.preference);

  const dimCards = [
    {
      key: 'foundation',
      icon: User,
      title: p.dnaDimFoundation,
      desc: p.dnaDimFoundationDesc,
      conf: confidence.foundation,
      body: (
        <div className="space-y-2 text-sm text-gray-700">
          <div>
            <span className="text-gray-500">{p.experienceLevel}：</span>
            {foundation?.target_level || foundation?.background?.experience_level || p.notSet}
          </div>
          <div>
            <span className="text-gray-500">{p.dailyLearningTime}：</span>
            {foundation?.daily_learning_time_minutes != null
              ? `${foundation.daily_learning_time_minutes} ${p.minutes}`
              : p.notSet}
          </div>
          {(goals.declared_short_term || goals.immediate_challenge) && (
            <div className="pt-1 text-gray-600 line-clamp-2">
              {goals.immediate_challenge || goals.declared_short_term}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'mastery',
      icon: Layers,
      title: p.dnaDimMastery,
      desc: p.dnaDimMasteryDesc,
      conf: confidence.mastery,
      body: (
        <div className="space-y-3">
          <MetricBar
            label={p.dnaAvgMastery}
            valueLabel={avgMastery != null ? formatMasteryScore(avgMastery) : p.notSet}
            value={pct(avgMastery)}
          />
          <div className="text-xs text-gray-500">
            {p.dnaTrackedKeys}：{mastery.tracked_keys ?? 0}
          </div>
          {lowMastery.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {lowMastery.slice(0, 4).map((m: any, i: number) => (
                <Badge
                  key={i}
                  variant="outline"
                  className="text-xs border-amber-300 text-amber-700 max-w-[11rem] truncate"
                  title={String(m.label || m.knowledge_key || m)}
                >
                  {formatMasteryLabel(m)}
                </Badge>
              ))}
            </div>
          )}
          {forgetting.length > 0 && (
            <div className="text-xs text-rose-600">
              {p.dnaForgettingRisk}：{forgetting.length}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'behavior',
      icon: Flame,
      title: p.dnaDimBehavior,
      desc: p.dnaDimBehaviorDesc,
      conf: confidence.behavior,
      body: (
        <div className="space-y-3">
          <MetricBar
            label={p.optimalSession}
            valueLabel={`${learningProfile?.optimalSessionLength ?? behavior.optimal_session_minutes ?? '—'} ${p.minutes}`}
            value={pct((learningProfile?.optimalSessionLength ?? behavior.optimal_session_minutes ?? 0) / 60, 100)}
          />
          {behavior.active_vs_wall_ratio != null && (
            <MetricBar
              label={p.dnaActiveRatio}
              valueLabel={`${Math.min(100, Math.round(Number(behavior.active_vs_wall_ratio) * 100))}%`}
              value={Math.min(100, pct(behavior.active_vs_wall_ratio))}
            />
          )}
          <div className="text-xs text-gray-500">
            {p.dnaEventWindow}：{behavior.event_count_window ?? 0}
          </div>
        </div>
      ),
    },
    {
      key: 'capability',
      icon: Zap,
      title: p.dnaDimCapability,
      desc: p.dnaDimCapabilityDesc,
      conf: confidence.capability,
      body: (
        <div className="space-y-3">
          <MetricBar
            label={p.dnaIndependence}
            valueLabel={independence != null ? `${Math.round(pct(independence))}%` : p.notSet}
            value={pct(independence)}
          />
          <MetricBar
            label={p.dnaPersistence}
            valueLabel={persistence != null ? `${Math.round(pct(persistence))}%` : p.notSet}
            value={pct(persistence)}
          />
          <MetricBar
            label={p.hintUsageRate}
            valueLabel={`${Math.round((learningProfile?.hintUsageRate ?? capability.hint_dependency ?? 0) * 100)}%`}
            value={pct(learningProfile?.hintUsageRate ?? capability.hint_dependency)}
          />
        </div>
      ),
    },
    {
      key: 'preference',
      icon: Compass,
      title: p.dnaDimPreference,
      desc: p.dnaDimPreferenceDesc,
      conf: confidence.preference,
      body: (
        <div className="space-y-2 text-sm">
          <div className="text-[11px] font-medium text-gray-500">声明偏好</div>
          {declaredChips.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {declaredChips.map((chip) => (
                <Badge
                  key={chip.key}
                  variant="outline"
                  className="text-xs font-normal text-slate-700 border-slate-200 bg-slate-50"
                >
                  {chip.label}
                </Badge>
              ))}
            </div>
          ) : (
            <div className="text-gray-500 text-xs">{p.notSet}</div>
          )}
          <div className="text-[11px] font-medium text-gray-500 pt-1">系统观察偏好</div>
          <div className="flex flex-wrap gap-2">
            {hasObservedSignal ? (
              <Badge className="bg-slate-800 text-white border-0 text-xs">
                {labelObserved(String(preference.observed.preference))}
                {` · ${observedConf.toFixed(2)}`}
              </Badge>
            ) : null}
            {learningProfile?.prefersAudio && (
              <Badge className="bg-brand-purple/10 text-brand-purple border-0">{p.audio}</Badge>
            )}
            {learningProfile?.prefersVisual && (
              <Badge className="bg-brand-pink/10 text-brand-pink border-0">{p.visual}</Badge>
            )}
            {learningProfile?.prefersText && (
              <Badge className="bg-brand-gold/10 text-brand-gold border-0">{p.text}</Badge>
            )}
            {!hasObservedSignal &&
              !learningProfile?.prefersAudio &&
              !learningProfile?.prefersVisual &&
              !learningProfile?.prefersText && (
                <span className="text-gray-500 text-xs">{p.notSet}</span>
              )}
          </div>
          {observedSample > 0 && (
            <div className="text-[11px] text-gray-400">
              观察样本 {observedSample}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'goals',
      icon: Target,
      title: p.dnaDimGoals,
      desc: p.dnaDimGoalsDesc,
      conf: confidence.goals,
      body: (
        <div className="space-y-2 text-sm text-gray-700">
          {goals.declared_short_term && (
            <div>
              <span className="text-gray-500">{p.shortTermGoals}：</span>
              <span className="line-clamp-2">{String(goals.declared_short_term)}</span>
            </div>
          )}
          {goals.declared_long_term && (
            <div>
              <span className="text-gray-500">{p.longTermGoals}：</span>
              <span className="line-clamp-2">{String(goals.declared_long_term)}</span>
            </div>
          )}
          {activeGoals.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {activeGoals.slice(0, 4).map((g: any, i: number) => (
                <Badge key={i} variant="outline" className="text-xs">
                  {g.goal || g.goal_type || p.dnaActiveGoal}
                </Badge>
              ))}
            </div>
          ) : (
            !goals.declared_short_term &&
            !goals.declared_long_term && (
              <span className="text-gray-500">{p.notSet}</span>
            )
          )}
        </div>
      ),
    },
  ];

  return (
    <section className="rounded-2xl border border-brand-purple/15 bg-gradient-to-br from-white via-brand-purple/[0.03] to-brand-pink/[0.04] p-6 md:p-8">
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 mb-6">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-brand-purple/10 text-brand-purple text-xs font-medium mb-3">
            <Sparkles className="w-3.5 h-3.5" />
            {p.dnaBadge}
          </div>
          <h2 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Brain className="w-6 h-6 text-brand-purple" />
            {p.dnaTitle}
          </h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {stale && (
            <Badge className="bg-amber-50 text-amber-700 border-amber-200">{p.dnaStale}</Badge>
          )}
          <Badge variant="outline" className="text-gray-600">
            v{profileVersion}
          </Badge>
          {learningProfile?.learningVelocity && (
            <Badge className="bg-brand-purple/10 text-brand-purple border-0">
              <TrendingUp className="w-3 h-3 mr-1" />
              {learningProfile.learningVelocity}
            </Badge>
          )}
        </div>
      </div>

      {/* DNA summary strip */}
      {learningProfile && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
          <div className="rounded-xl bg-white border border-gray-100 p-4">
            <div className="text-xs text-gray-500 mb-1">{p.avgSuccessRate}</div>
            <div className="text-xl font-bold text-gray-900">
              {Math.round(learningProfile.avgSuccessRate)}%
            </div>
          </div>
          <div className="rounded-xl bg-white border border-gray-100 p-4">
            <div className="text-xs text-gray-500 mb-1">{p.dnaIndependence}</div>
            <div className="text-xl font-bold text-gray-900">
              {independence != null ? `${Math.round(pct(independence))}%` : '—'}
            </div>
          </div>
          <div className="rounded-xl bg-white border border-gray-100 p-4">
            <div className="text-xs text-gray-500 mb-1">{p.preferredDifficulty}</div>
            <div className="text-xl font-bold text-gray-900">
              {(dna.preferred_difficulty ?? learningProfile.preferredDifficulty)?.toFixed?.(1) ??
                learningProfile.preferredDifficulty.toFixed(1)}
              <span className="text-sm font-normal text-gray-400"> / 5</span>
            </div>
          </div>
          <div className="rounded-xl bg-white border border-gray-100 p-4">
            <div className="text-xs text-gray-500 mb-1">{p.dnaAvgMastery}</div>
            <div className="text-xl font-bold text-gray-900">
              {formatMasteryScore(avgMastery)}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {dimCards.map((card) => (
          <div
            key={card.key}
            className="rounded-xl bg-white border border-gray-100 p-5 shadow-sm hover:border-brand-purple/20 transition-colors"
          >
            <div className="flex items-start justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-lg bg-brand-purple/10">
                  <card.icon className="w-4 h-4 text-brand-purple" />
                </div>
                <div>
                  <div className="font-semibold text-gray-900 text-sm">{card.title}</div>
                  <div className="text-xs text-gray-500">{card.desc}</div>
                </div>
              </div>
              {card.conf != null && (
                <span className="text-[10px] uppercase tracking-wide text-gray-400 whitespace-nowrap">
                  {p.dnaConfidence} {Math.round(pct(card.conf))}%
                </span>
              )}
            </div>
            {card.body}
          </div>
        ))}
      </div>
    </section>
  );
}

export default LearnerDnaSection;
