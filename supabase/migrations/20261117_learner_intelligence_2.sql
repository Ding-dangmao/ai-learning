-- Learner Intelligence 2.0: tutorial assessments + capability domains
-- No auth.users FK (TOPC opaque user ids)

-- Extend learning_events check: drop and recreate with new types
ALTER TABLE public.learning_events DROP CONSTRAINT IF EXISTS learning_events_type_check;
ALTER TABLE public.learning_events ADD CONSTRAINT learning_events_type_check CHECK (
  event_type IN (
    'learning_started',
    'content_viewed',
    'content_completed',
    'question_answered',
    'task_attempted',
    'task_completed',
    'task_failed',
    'hint_requested',
    'example_viewed',
    'knowledge_revisited',
    'project_submitted',
    'project_evaluated',
    'goal_updated',
    'recommendation_clicked',
    'recommendation_dismissed',
    'recommendation_impressed',
    'active_time_tick',
    'content_reading_progress',
    'code_practice_activity',
    'assessment_started',
    'assessment_submitted',
    'assessment_skipped'
  )
);

CREATE TABLE IF NOT EXISTS public.tutorial_assessment_blueprints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  path_id uuid NOT NULL,
  trigger_step_index integer NOT NULL DEFAULT 1,
  trigger_ratio double precision NOT NULL DEFAULT 0.5,
  assessment_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tab_path ON public.tutorial_assessment_blueprints(path_id);

CREATE TABLE IF NOT EXISTS public.tutorial_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  path_id uuid NOT NULL,
  user_id uuid NOT NULL,
  blueprint_id uuid,
  stage text NOT NULL DEFAULT 'mid',
  status text NOT NULL DEFAULT 'pending',
  trigger_step_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tutorial_assessments_status_check CHECK (
    status IN ('pending','ready','in_progress','submitted','evaluated','skipped')
  )
);
CREATE INDEX IF NOT EXISTS idx_ta_user_path ON public.tutorial_assessments(user_id, path_id);

CREATE TABLE IF NOT EXISTS public.assessment_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL,
  knowledge_key text,
  knowledge_id uuid,
  question_type text NOT NULL,
  cognitive_level text NOT NULL,
  question_content jsonb NOT NULL DEFAULT '{}'::jsonb,
  answer_rubric jsonb NOT NULL DEFAULT '{}'::jsonb,
  difficulty_level integer,
  max_score double precision DEFAULT 100,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_aq_assessment ON public.assessment_questions(assessment_id);

CREATE TABLE IF NOT EXISTS public.assessment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL,
  assessment_id uuid NOT NULL,
  user_id uuid NOT NULL,
  answer jsonb NOT NULL DEFAULT '{}'::jsonb,
  duration_seconds integer,
  hints_used integer NOT NULL DEFAULT 0,
  event_id uuid,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessment_attempts_event_unique UNIQUE (user_id, event_id)
);
CREATE INDEX IF NOT EXISTS idx_aa_assessment ON public.assessment_attempts(assessment_id, user_id);

CREATE TABLE IF NOT EXISTS public.assessment_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL,
  assessment_id uuid NOT NULL,
  total_score double precision,
  dimensions jsonb NOT NULL DEFAULT '{}'::jsonb,
  strengths jsonb,
  weaknesses jsonb,
  misconceptions jsonb,
  confidence double precision,
  drives_mastery boolean NOT NULL DEFAULT false,
  evaluator_model text,
  evaluated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ae_assessment ON public.assessment_evaluations(assessment_id);

CREATE TABLE IF NOT EXISTS public.assessment_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evaluation_id uuid,
  assessment_id uuid NOT NULL,
  user_id uuid NOT NULL,
  knowledge_key text NOT NULL,
  knowledge_id uuid,
  result text NOT NULL,
  score double precision,
  domain_slug text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessment_evidence_result_check CHECK (
    result IN ('demonstrated','partially_demonstrated','failed','uncertain')
  )
);
CREATE INDEX IF NOT EXISTS idx_aev_user_key ON public.assessment_evidence(user_id, knowledge_key);

-- Capability domain tree
CREATE TABLE IF NOT EXISTS public.capability_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text,
  level integer NOT NULL DEFAULT 1,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.capability_knowledge_mapping (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id uuid NOT NULL,
  knowledge_key text,
  knowledge_id uuid,
  importance double precision NOT NULL DEFAULT 1,
  is_core boolean NOT NULL DEFAULT false,
  mapping_source text NOT NULL DEFAULT 'seed',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ckm_domain ON public.capability_knowledge_mapping(domain_id);
CREATE INDEX IF NOT EXISTS idx_ckm_key ON public.capability_knowledge_mapping(knowledge_key);

-- RLS permissive (local/demo parity)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'tutorial_assessment_blueprints','tutorial_assessments','assessment_questions',
    'assessment_attempts','assessment_evaluations','assessment_evidence',
    'capability_domains','capability_knowledge_mapping'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS demo_all_%I ON public.%I', t, t);
    EXECUTE format(
      'CREATE POLICY demo_all_%I ON public.%I FOR ALL USING (true) WITH CHECK (true)',
      t, t
    );
  END LOOP;
END $$;

-- Seed L1 domains + C++ subtree
INSERT INTO public.capability_domains (id, parent_id, name, slug, description, level, sort_order)
VALUES
  ('a1000001-0000-4000-8000-000000000001', NULL, '软件开发', 'software-dev', '语言、框架、工程', 1, 10),
  ('a1000001-0000-4000-8000-000000000002', NULL, '计算机基础', 'cs-fundamentals', '组成原理、操作系统、算法', 1, 20),
  ('a1000001-0000-4000-8000-000000000003', NULL, '网络技术', 'networking', 'TCP/IP、协议、服务', 1, 30),
  ('a1000001-0000-4000-8000-000000000004', NULL, '硬件与嵌入式', 'embedded', 'MCU、接口、驱动', 1, 40),
  ('a1000001-0000-4000-8000-000000000005', NULL, '数据库', 'database', 'SQL、索引、事务', 1, 50),
  ('a1000001-0000-4000-8000-000000000006', NULL, '人工智能', 'ai', 'ML、LLM、Agent', 1, 60),
  ('a1000001-0000-4000-8000-000000000007', NULL, '系统与运维', 'sysops', 'Linux、Docker、部署', 1, 70),
  ('a1000001-0000-4000-8000-000000000008', NULL, '安全技术', 'security', '认证、漏洞、防护', 1, 80)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.capability_domains (id, parent_id, name, slug, description, level, sort_order)
VALUES
  ('a1000001-0000-4000-8000-000000000101', 'a1000001-0000-4000-8000-000000000001', 'C++', 'cpp', 'C++ 语言与工程', 2, 1),
  ('a1000001-0000-4000-8000-000000000102', 'a1000001-0000-4000-8000-000000000001', 'Python', 'python', 'Python 语言', 2, 2),
  ('a1000001-0000-4000-8000-000000000103', 'a1000001-0000-4000-8000-000000000001', '后端开发', 'backend', 'HTTP、API、服务', 2, 3),
  ('a1000001-0000-4000-8000-000000000104', 'a1000001-0000-4000-8000-000000000001', '前端开发', 'frontend', 'Web 前端', 2, 4),
  ('a1000001-0000-4000-8000-000000000201', 'a1000001-0000-4000-8000-000000000002', '操作系统', 'os', '进程、内存、文件系统', 2, 1),
  ('a1000001-0000-4000-8000-000000000202', 'a1000001-0000-4000-8000-000000000002', '计算机组成', 'computer-org', 'CPU、Cache、I/O', 2, 2),
  ('a1000001-0000-4000-8000-000000000203', 'a1000001-0000-4000-8000-000000000002', '数据结构与算法', 'dsa', '数据结构与算法', 2, 3),
  ('a1000001-0000-4000-8000-000000000301', 'a1000001-0000-4000-8000-000000000003', 'TCP/IP', 'tcp-ip', '网络协议栈', 2, 1)
ON CONFLICT (slug) DO NOTHING;

-- C++ L3 nodes
INSERT INTO public.capability_domains (id, parent_id, name, slug, description, level, sort_order)
VALUES
  ('a1000001-0000-4000-8000-000000001001', 'a1000001-0000-4000-8000-000000000101', '基础语法', 'cpp-basics', NULL, 3, 1),
  ('a1000001-0000-4000-8000-000000001002', 'a1000001-0000-4000-8000-000000000101', '指针与内存', 'cpp-pointers-memory', NULL, 3, 2),
  ('a1000001-0000-4000-8000-000000001003', 'a1000001-0000-4000-8000-000000000101', '面向对象', 'cpp-oop', NULL, 3, 3),
  ('a1000001-0000-4000-8000-000000001004', 'a1000001-0000-4000-8000-000000000101', 'STL', 'cpp-stl', NULL, 3, 4),
  ('a1000001-0000-4000-8000-000000001005', 'a1000001-0000-4000-8000-000000000101', '并发编程', 'cpp-concurrency', NULL, 3, 5)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.capability_knowledge_mapping (domain_id, knowledge_key, importance, is_core, mapping_source)
VALUES
  ('a1000001-0000-4000-8000-000000001002', 'concept:pointer-basics', 1.2, true, 'seed'),
  ('a1000001-0000-4000-8000-000000001002', 'concept:pointer-array', 1.0, true, 'seed'),
  ('a1000001-0000-4000-8000-000000001002', 'concept:pointer-vs-array', 1.0, true, 'seed'),
  ('a1000001-0000-4000-8000-000000001002', 'concept:pointer-array-difference', 1.0, true, 'seed'),
  ('a1000001-0000-4000-8000-000000001002', 'concept:pointer-null-dangling', 1.0, true, 'seed'),
  ('a1000001-0000-4000-8000-000000001002', 'concept:dynamic-memory', 1.3, true, 'seed'),
  ('a1000001-0000-4000-8000-000000001002', 'skill:dynamic-memory-management', 1.2, true, 'seed'),
  ('a1000001-0000-4000-8000-000000001002', 'concept:smart-pointer', 1.1, true, 'seed'),
  ('a1000001-0000-4000-8000-000000001002', 'concept:smart-pointer-raii', 1.1, true, 'seed'),
  ('a1000001-0000-4000-8000-000000001002', 'concept:smart-pointers-raii', 1.1, true, 'seed'),
  ('a1000001-0000-4000-8000-000000001002', 'concept:raii-application', 1.0, false, 'seed'),
  ('a1000001-0000-4000-8000-000000001002', 'concept:memory-leak', 1.2, true, 'seed'),
  ('a1000001-0000-4000-8000-000000001002', 'skill:memory-leak-detection', 1.1, true, 'seed'),
  ('a1000001-0000-4000-8000-000000000101', 'skill:cpp', 1.5, true, 'seed'),
  ('a1000001-0000-4000-8000-000000000101', 'skill:c++', 1.5, true, 'seed'),
  ('a1000001-0000-4000-8000-000000000301', 'concept:tcp', 1.2, true, 'seed'),
  ('a1000001-0000-4000-8000-000000000301', 'skill:tcp', 1.0, false, 'seed')
ON CONFLICT DO NOTHING;
