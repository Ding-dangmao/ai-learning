import React, { useState, useEffect } from 'react';
import { useAuth } from '@/hooks/auth';
import { useUserProfile } from '@/hooks/profile/useUserProfile';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { MainNav } from '@/components/navigation';
import { User, Brain, Save, Mail, Palette, CreditCard } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/ui/use-toast';
import { useI18n } from '@/i18n/I18nProvider';
import { ThemePicker } from '@/components/theme';
import { useSubscription } from '@/hooks/subscription/useSubscription';

export default function SettingsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { t } = useI18n();
  const { profile, loading: profileLoading, updateProfile } = useUserProfile();
  const { plan, subscription, loading: subLoading } = useSubscription();

  // Account settings state
  const [email, setEmail] = useState(user?.email || '');
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [timezone, setTimezone] = useState('UTC');

  // Learning preferences state
  const [learningStyle, setLearningStyle] = useState('');
  const [preferredPace, setPreferredPace] = useState('');
  const [contentComplexity, setContentComplexity] = useState('');
  const [learningGoals, setLearningGoals] = useState('');
  const [preferredFormat, setPreferredFormat] = useState<string[]>([]);
  const [dailyLearningTime, setDailyLearningTime] = useState(30);
  const [preferredTimes, setPreferredTimes] = useState<string[]>([]);
  const [notifications, setNotifications] = useState({
    dailyReminders: true,
    weeklyProgress: true,
    newFeatures: false
  });
  const [saving, setSaving] = useState(false);

  // Load profile data when it's available
  useEffect(() => {
    if (profile) {
      setDisplayName(profile.display_name || '');
      setBio(profile.bio || '');
      setTimezone(profile.timezone || 'UTC');
      setLearningStyle(profile.learning_style || '');
      setPreferredPace(profile.preferred_pace || '');
      setContentComplexity(profile.content_complexity || '');
      setLearningGoals(
        Array.isArray(profile.learning_goals)
          ? (profile.learning_goals as string[]).join('\n')
          : typeof profile.learning_goals === 'string'
            ? profile.learning_goals
            : '',
      );
      setPreferredFormat((profile.preferred_formats as string[]) || []);
      setDailyLearningTime(profile.daily_learning_time_minutes || 30);
      setPreferredTimes((profile.preferred_learning_times as string[]) || []);
      setNotifications(profile.notification_preferences as any || {
        dailyReminders: true,
        weeklyProgress: true,
        newFeatures: false
      });
    }
  }, [profile]);

  const handleFormatChange = (format: string, checked: boolean) => {
    if (checked) {
      setPreferredFormat([...preferredFormat, format]);
    } else {
      setPreferredFormat(preferredFormat.filter(f => f !== format));
    }
  };

  const handleTimeChange = (time: string, checked: boolean) => {
    if (checked) {
      setPreferredTimes([...preferredTimes, time]);
    } else {
      setPreferredTimes(preferredTimes.filter(t => t !== time));
    }
  };

  const handleSave = async () => {
    if (!user) return;

    try {
      setSaving(true);
      await updateProfile({
        display_name: displayName,
        bio: bio,
        timezone: timezone,
        learning_style: learningStyle as any,
        preferred_pace: preferredPace as any,
        content_complexity: contentComplexity as any,
        learning_goals: learningGoals,
        preferred_formats: preferredFormat,
        daily_learning_time_minutes: dailyLearningTime,
        preferred_learning_times: preferredTimes,
        notification_preferences: notifications,
      });

      toast({
        title: t.settings.savedTitle,
        description: t.settings.savedDesc,
      });
    } catch (error) {
      console.error('Error saving settings:', error);
      toast({
        title: t.settings.errorTitle,
        description: t.settings.errorDesc,
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  if (!user) {
    navigate('/sign-in');
    return null;
  }

  return (
    <div className="stack-page">
      <MainNav />

      <div className="w-full max-w-5xl mx-auto py-8 px-4 sm:px-6">
        <div className="mb-8">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{t.settings.title}</h1>
          <p className="text-muted-foreground mt-2">
            {t.settings.subtitle}
          </p>
        </div>

        <div className="grid gap-8">
          {/* Subscription */}
          <Card className="stack-panel border-0 shadow-none">
            <CardHeader>
              <div className="flex items-center gap-2">
                <CreditCard className="h-5 w-5" />
                <CardTitle>订阅方案</CardTitle>
              </div>
              <CardDescription>
                默认免费版。支付渠道尚未接入时，订阅按钮用于切换预览方案；学习与测评数据始终保留。
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-muted-foreground">
                {subLoading
                  ? "加载中…"
                  : `当前：${plan?.name_zh || subscription?.plan_code || "免费版"}${
                      subscription?.payment_status === "unpaid" ? "（预览未支付）" : ""
                    }`}
              </div>
              <Button variant="outline" onClick={() => navigate("/pricing")}>
                查看并订阅
              </Button>
            </CardContent>
          </Card>

          {/* Appearance / multi-theme */}
          <Card className="stack-panel border-0 shadow-none">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Palette className="h-5 w-5" />
                <CardTitle>{t.settings.appearanceTitle}</CardTitle>
              </div>
              <CardDescription>
                {t.settings.appearanceDesc}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ThemePicker />
            </CardContent>
          </Card>

          {/* Account Settings */}
          <Card className="stack-panel border-0 shadow-none">
            <CardHeader>
              <div className="flex items-center gap-2">
                <User className="h-5 w-5" />
                <CardTitle>{t.settings.accountTitle}</CardTitle>
              </div>
              <CardDescription>
                {t.settings.accountDesc}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="email">{t.settings.email}</Label>
                  <Input
                    id="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled
                    className="bg-muted"
                  />
                  <p className="text-sm text-muted-foreground">
                    {t.settings.emailHint}
                  </p>
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="displayName">{t.settings.displayName}</Label>
                  <Input
                    id="displayName"
                    placeholder={t.settings.displayNamePlaceholder}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="bio">{t.settings.bio}</Label>
                  <Textarea
                    id="bio"
                    placeholder={t.settings.bioPlaceholder}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    rows={2}
                  />
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="timezone">{t.settings.timezone}</Label>
                  <Select value={timezone} onValueChange={setTimezone}>
                    <SelectTrigger>
                      <SelectValue placeholder={t.settings.timezonePlaceholder} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="UTC">UTC</SelectItem>
                      <SelectItem value="America/New_York">{t.settings.tzEastern}</SelectItem>
                      <SelectItem value="America/Chicago">{t.settings.tzCentral}</SelectItem>
                      <SelectItem value="America/Denver">{t.settings.tzMountain}</SelectItem>
                      <SelectItem value="America/Los_Angeles">{t.settings.tzPacific}</SelectItem>
                      <SelectItem value="Europe/London">{t.settings.tzLondon}</SelectItem>
                      <SelectItem value="Europe/Paris">{t.settings.tzParis}</SelectItem>
                      <SelectItem value="Asia/Tokyo">{t.settings.tzTokyo}</SelectItem>
                      <SelectItem value="Asia/Singapore">{t.settings.tzSingapore}</SelectItem>
                      <SelectItem value="Australia/Sydney">{t.settings.tzSydney}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <Separator />

              <div className="space-y-4">
                <h4 className="text-sm font-medium flex items-center gap-2">
                  <Mail className="h-4 w-4" />
                  {t.settings.notifications}
                </h4>

                <div className="space-y-3">
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="dailyReminders"
                      checked={notifications.dailyReminders}
                      onCheckedChange={(checked) =>
                        setNotifications(prev => ({ ...prev, dailyReminders: checked as boolean }))
                      }
                    />
                    <Label htmlFor="dailyReminders">{t.settings.dailyReminders}</Label>
                  </div>

                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="weeklyProgress"
                      checked={notifications.weeklyProgress}
                      onCheckedChange={(checked) =>
                        setNotifications(prev => ({ ...prev, weeklyProgress: checked as boolean }))
                      }
                    />
                    <Label htmlFor="weeklyProgress">{t.settings.weeklyProgress}</Label>
                  </div>

                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="newFeatures"
                      checked={notifications.newFeatures}
                      onCheckedChange={(checked) =>
                        setNotifications(prev => ({ ...prev, newFeatures: checked as boolean }))
                      }
                    />
                    <Label htmlFor="newFeatures">{t.settings.newFeatures}</Label>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Learning Preferences */}
          <Card className="stack-panel border-0 shadow-none">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Brain className="h-5 w-5" />
                <CardTitle>{t.settings.learningTitle}</CardTitle>
              </div>
              <CardDescription>
                {t.settings.learningDesc}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid md:grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="learningStyle">{t.settings.learningStyle}</Label>
                  <Select value={learningStyle} onValueChange={setLearningStyle}>
                    <SelectTrigger>
                      <SelectValue placeholder={t.settings.learningStylePlaceholder} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="visual">{t.settings.styleVisual}</SelectItem>
                      <SelectItem value="auditory">{t.settings.styleAuditory}</SelectItem>
                      <SelectItem value="kinesthetic">{t.settings.styleKinesthetic}</SelectItem>
                      <SelectItem value="reading">{t.settings.styleReading}</SelectItem>
                      <SelectItem value="multimodal">{t.settings.styleMultimodal}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="preferredPace">{t.settings.preferredPace}</Label>
                  <Select value={preferredPace} onValueChange={setPreferredPace}>
                    <SelectTrigger>
                      <SelectValue placeholder={t.settings.pacePlaceholder} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="slow">{t.settings.paceSlow}</SelectItem>
                      <SelectItem value="moderate">{t.settings.paceModerate}</SelectItem>
                      <SelectItem value="fast">{t.settings.paceFast}</SelectItem>
                      <SelectItem value="adaptive">{t.settings.paceAdaptive}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="contentComplexity">{t.settings.contentComplexity}</Label>
                <Select value={contentComplexity} onValueChange={setContentComplexity}>
                  <SelectTrigger>
                    <SelectValue placeholder={t.settings.complexityPlaceholder} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="beginner">{t.settings.complexityBeginner}</SelectItem>
                    <SelectItem value="intermediate">{t.settings.complexityIntermediate}</SelectItem>
                    <SelectItem value="advanced">{t.settings.complexityAdvanced}</SelectItem>
                    <SelectItem value="expert">{t.settings.complexityExpert}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="learningGoals">{t.settings.learningGoals}</Label>
                <Textarea
                  id="learningGoals"
                  placeholder={t.settings.learningGoalsPlaceholder}
                  value={learningGoals}
                  onChange={(e) => setLearningGoals(e.target.value)}
                  rows={3}
                />
              </div>

              <div className="space-y-3">
                <Label>{t.settings.preferredFormats}</Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    { value: 'Interactive tutorials', label: t.settings.formatInteractive },
                    { value: 'Video content', label: t.settings.formatVideo },
                    { value: 'Written articles', label: t.settings.formatArticles },
                    { value: 'Code examples', label: t.settings.formatCode },
                    { value: 'Quizzes & assessments', label: t.settings.formatQuizzes },
                    { value: 'Case studies', label: t.settings.formatCaseStudies },
                    { value: 'Infographics', label: t.settings.formatInfographics },
                    { value: 'Audio content', label: t.settings.formatAudio },
                  ].map((format) => (
                    <div key={format.value} className="flex items-center space-x-2">
                      <Checkbox
                        id={format.value}
                        checked={preferredFormat.includes(format.value)}
                        onCheckedChange={(checked) => handleFormatChange(format.value, checked as boolean)}
                      />
                      <Label htmlFor={format.value} className="text-sm">{format.label}</Label>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="dailyLearningTime">{t.settings.dailyGoal}</Label>
                <Input
                  id="dailyLearningTime"
                  type="number"
                  min="5"
                  max="480"
                  value={dailyLearningTime}
                  onChange={(e) => setDailyLearningTime(parseInt(e.target.value) || 30)}
                />
                <p className="text-sm text-muted-foreground">
                  {t.settings.dailyGoalHint}
                </p>
              </div>

              <div className="space-y-3">
                <Label>{t.settings.preferredTimes}</Label>
                <p className="text-sm text-muted-foreground">
                  {t.settings.preferredTimesHint}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { value: 'Morning', label: t.settings.morning },
                    { value: 'Afternoon', label: t.settings.afternoon },
                    { value: 'Evening', label: t.settings.evening },
                  ].map((time) => (
                    <div key={time.value} className="flex items-center space-x-2">
                      <Checkbox
                        id={time.value}
                        checked={preferredTimes.includes(time.value)}
                        onCheckedChange={(checked) => handleTimeChange(time.value, checked as boolean)}
                      />
                      <Label htmlFor={time.value} className="text-sm">{time.label}</Label>
                    </div>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Save Button */}
          <div className="flex justify-end">
            <Button
              onClick={handleSave}
              className="flex items-center gap-2"
              disabled={saving || profileLoading}
            >
              <Save className="h-4 w-4" />
              {saving ? t.settings.saving : t.settings.save}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}