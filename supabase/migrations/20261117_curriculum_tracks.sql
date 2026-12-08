-- Admin-designed curriculum tracks: sequential nodes + prerequisite knowledge packs.
-- Users enroll and generate tutorials per prerequisite; admin UI comes later (seeded for now).

CREATE TABLE IF NOT EXISTS public.curriculum_tracks (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  subtitle text,
  description text,
  objective text,
  difficulty text DEFAULT 'intermediate',
  estimated_hours numeric(5,1),
  status text DEFAULT 'draft' NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  cover_emoji text,
  sort_order integer DEFAULT 0 NOT NULL,
  created_by uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_curriculum_tracks_status
  ON public.curriculum_tracks (status, sort_order);

CREATE TABLE IF NOT EXISTS public.curriculum_nodes (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  track_id uuid NOT NULL REFERENCES public.curriculum_tracks(id) ON DELETE CASCADE,
  order_index integer DEFAULT 0 NOT NULL,
  title text NOT NULL,
  description text,
  objective text NOT NULL,
  tip text,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  UNIQUE (track_id, order_index)
);

CREATE INDEX IF NOT EXISTS idx_curriculum_nodes_track
  ON public.curriculum_nodes (track_id, order_index);

-- Admin-curated prerequisite knowledge for each node.
CREATE TABLE IF NOT EXISTS public.curriculum_prereqs (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  node_id uuid NOT NULL REFERENCES public.curriculum_nodes(id) ON DELETE CASCADE,
  order_index integer DEFAULT 0 NOT NULL,
  title text NOT NULL,
  summary text,
  -- Prompt seed for user-generated tutorial
  topic_prompt text NOT NULL,
  knowledge_outline jsonb DEFAULT '[]'::jsonb NOT NULL,
  estimated_minutes integer DEFAULT 30,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  UNIQUE (node_id, order_index)
);

CREATE INDEX IF NOT EXISTS idx_curriculum_prereqs_node
  ON public.curriculum_prereqs (node_id, order_index);

CREATE TABLE IF NOT EXISTS public.curriculum_enrollments (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  user_id uuid NOT NULL,
  track_id uuid NOT NULL REFERENCES public.curriculum_tracks(id) ON DELETE CASCADE,
  status text DEFAULT 'active' NOT NULL CHECK (status IN ('active', 'completed', 'abandoned')),
  current_node_id uuid REFERENCES public.curriculum_nodes(id) ON DELETE SET NULL,
  started_at timestamptz DEFAULT now() NOT NULL,
  completed_at timestamptz,
  updated_at timestamptz DEFAULT now() NOT NULL,
  UNIQUE (user_id, track_id)
);

CREATE INDEX IF NOT EXISTS idx_curriculum_enrollments_user
  ON public.curriculum_enrollments (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.curriculum_node_progress (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  enrollment_id uuid NOT NULL REFERENCES public.curriculum_enrollments(id) ON DELETE CASCADE,
  node_id uuid NOT NULL REFERENCES public.curriculum_nodes(id) ON DELETE CASCADE,
  status text DEFAULT 'locked' NOT NULL
    CHECK (status IN ('locked', 'available', 'in_progress', 'completed')),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz DEFAULT now() NOT NULL,
  UNIQUE (enrollment_id, node_id)
);

CREATE INDEX IF NOT EXISTS idx_curriculum_node_progress_enrollment
  ON public.curriculum_node_progress (enrollment_id);

CREATE TABLE IF NOT EXISTS public.curriculum_prereq_progress (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  enrollment_id uuid NOT NULL REFERENCES public.curriculum_enrollments(id) ON DELETE CASCADE,
  prereq_id uuid NOT NULL REFERENCES public.curriculum_prereqs(id) ON DELETE CASCADE,
  status text DEFAULT 'pending' NOT NULL
    CHECK (status IN ('pending', 'generating', 'ready', 'mastered')),
  path_id uuid REFERENCES public.learning_paths(id) ON DELETE SET NULL,
  started_at timestamptz,
  mastered_at timestamptz,
  updated_at timestamptz DEFAULT now() NOT NULL,
  UNIQUE (enrollment_id, prereq_id)
);

CREATE INDEX IF NOT EXISTS idx_curriculum_prereq_progress_enrollment
  ON public.curriculum_prereq_progress (enrollment_id);

-- TOPC opaque sessions: auth.uid() is null; match book-learning demo posture.
ALTER TABLE public.curriculum_tracks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.curriculum_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.curriculum_prereqs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.curriculum_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.curriculum_node_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.curriculum_prereq_progress ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS demo_all_curriculum_tracks ON public.curriculum_tracks;
CREATE POLICY demo_all_curriculum_tracks ON public.curriculum_tracks
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS demo_all_curriculum_nodes ON public.curriculum_nodes;
CREATE POLICY demo_all_curriculum_nodes ON public.curriculum_nodes
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS demo_all_curriculum_prereqs ON public.curriculum_prereqs;
CREATE POLICY demo_all_curriculum_prereqs ON public.curriculum_prereqs
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS demo_all_curriculum_enrollments ON public.curriculum_enrollments;
CREATE POLICY demo_all_curriculum_enrollments ON public.curriculum_enrollments
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS demo_all_curriculum_node_progress ON public.curriculum_node_progress;
CREATE POLICY demo_all_curriculum_node_progress ON public.curriculum_node_progress
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS demo_all_curriculum_prereq_progress ON public.curriculum_prereq_progress;
CREATE POLICY demo_all_curriculum_prereq_progress ON public.curriculum_prereq_progress
  FOR ALL USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- Seed: one published track (admin UI deferred)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_track_id uuid;
  v_n1 uuid;
  v_n2 uuid;
  v_n3 uuid;
  v_n4 uuid;
  v_n5 uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.curriculum_tracks WHERE slug = 'mini-http-server') THEN
    RETURN;
  END IF;

  INSERT INTO public.curriculum_tracks (
    slug, title, subtitle, description, objective, difficulty, estimated_hours, status, cover_emoji, sort_order
  ) VALUES (
    'mini-http-server',
    '实现一个简易 HTTP 服务器',
    '从套接字到可路由的静态响应',
    '这是一条由管理员编排的能力型学习规划。你将按节点推进：每个节点先补齐管理员筛选的前置知识（自行生成教程），再完成该节点的实现目标。',
    '独立实现一个能解析 HTTP 请求、返回静态页面、并支持简易路由的迷你服务器。',
    'intermediate',
    12,
    'published',
    '🌐',
    1
  ) RETURNING id INTO v_track_id;

  INSERT INTO public.curriculum_nodes (track_id, order_index, title, description, objective, tip)
  VALUES
    (v_track_id, 0, '套接字与 TCP 基础',
     '弄清进程如何通过套接字收发字节流。',
     '用本机回环地址写一个最小 TCP echo：客户端发一句，服务端原样回。',
     '先保证能稳定监听与 accept，再谈 HTTP。')
  RETURNING id INTO v_n1;

  INSERT INTO public.curriculum_nodes (track_id, order_index, title, description, objective, tip)
  VALUES
    (v_track_id, 1, '解析 HTTP 请求行与头',
     '把原始字节流拆成方法、路径与头部字段。',
     '实现一个请求解析器：输入一段 HTTP 文本，输出 method / path / headers 结构。',
     '先支持 HTTP/1.0 与 1.1 的常见 GET；错误输入要能报错而不是崩溃。')
  RETURNING id INTO v_n2;

  INSERT INTO public.curriculum_nodes (track_id, order_index, title, description, objective, tip)
  VALUES
    (v_track_id, 2, '构造并返回静态响应',
     '学会正确拼装状态行、头部与正文。',
     '对任意 GET，返回 200 + text/html 的固定欢迎页；对未知方法返回 405。',
     '注意 Content-Length 与连接关闭时机。')
  RETURNING id INTO v_n3;

  INSERT INTO public.curriculum_nodes (track_id, order_index, title, description, objective, tip)
  VALUES
    (v_track_id, 3, '简易路由与静态文件',
     '按路径分发不同资源。',
     '实现 /、/about、/static/* 三类路由；静态文件从本地目录读取，找不到返回 404。',
     '路径规范化，防止目录穿越。')
  RETURNING id INTO v_n4;

  INSERT INTO public.curriculum_nodes (track_id, order_index, title, description, objective, tip)
  VALUES
    (v_track_id, 4, '联调、日志与验收',
     '把碎片拼成可演示的小服务。',
     '补上访问日志与优雅退出；用浏览器与 curl 完成一组验收用例并记录结果。',
     '验收清单写进 README，方便复现。')
  RETURNING id INTO v_n5;

  -- Node 1 prereqs
  INSERT INTO public.curriculum_prereqs (node_id, order_index, title, summary, topic_prompt, knowledge_outline, estimated_minutes)
  VALUES
    (v_n1, 0, 'TCP 三次握手与连接生命周期',
     '理解建立/关闭连接时两端发生了什么。',
     'TCP 三次握手、四次挥手与连接状态：面向实现网络服务的简明教程',
     '["握手目的","SYN/ACK","TIME_WAIT","半关闭"]'::jsonb, 35),
    (v_n1, 1, '套接字编程模型',
     'socket / bind / listen / accept / read / write / close。',
     '套接字编程入门：用阻塞 I/O 写最小 TCP 服务端与客户端',
     '["socket API","阻塞读写","错误处理","回环地址"]'::jsonb, 40),
    (v_n1, 2, '字节序与缓冲',
     '为什么网络数据要小心缓冲边界。',
     '网络编程中的缓冲、粘包与半包：如何正确读写字节流',
     '["粘包","半包","缓冲策略","消息边界"]'::jsonb, 30);

  -- Node 2
  INSERT INTO public.curriculum_prereqs (node_id, order_index, title, summary, topic_prompt, knowledge_outline, estimated_minutes)
  VALUES
    (v_n2, 0, 'HTTP 报文结构',
     '请求行、头部、空行、可选正文。',
     'HTTP/1.1 报文结构详解：请求行、头部字段与正文边界',
     '["请求行","Header","CRLF","Content-Length"]'::jsonb, 30),
    (v_n2, 1, 'URI 与方法语义',
     'GET/HEAD/POST 等常见方法及安全幂等含义。',
     'HTTP 方法与 URI：GET/POST/HEAD 的语义及服务端如何分支处理',
     '["幂等","安全方法","查询串","路径"]'::jsonb, 25);

  -- Node 3
  INSERT INTO public.curriculum_prereqs (node_id, order_index, title, summary, topic_prompt, knowledge_outline, estimated_minutes)
  VALUES
    (v_n3, 0, 'HTTP 响应与状态码',
     '2xx/4xx/5xx 的选用原则。',
     'HTTP 状态码与响应头：如何构造正确的服务端响应',
     '["200/404/405","Content-Type","Connection","Date"]'::jsonb, 25),
    (v_n3, 1, 'MIME 与字符集',
     '浏览器如何根据 Content-Type 呈现内容。',
     'Content-Type、字符集与静态 HTML 响应实践',
     '["text/html","charset","缓存头简介"]'::jsonb, 20);

  -- Node 4
  INSERT INTO public.curriculum_prereqs (node_id, order_index, title, summary, topic_prompt, knowledge_outline, estimated_minutes)
  VALUES
    (v_n4, 0, '路由匹配思路',
     '精确匹配、前缀匹配与参数路径。',
     '迷你 HTTP 路由设计：从路径表到处理器分发',
     '["精确匹配","前缀","优先级","处理器表"]'::jsonb, 30),
    (v_n4, 1, '静态文件与路径安全',
     '规范化路径，拒绝 .. 穿越。',
     '静态文件服务与路径安全：规范化、根目录限制与 404',
     '["realpath","目录穿越","默认首页","MIME 推断"]'::jsonb, 30);

  -- Node 5
  INSERT INTO public.curriculum_prereqs (node_id, order_index, title, summary, topic_prompt, knowledge_outline, estimated_minutes)
  VALUES
    (v_n5, 0, '服务日志与可观测性',
     '最小访问日志字段与排错方法。',
     '为迷你 HTTP 服务器设计访问日志与基础排错清单',
     '["访问日志字段","错误日志","复现步骤"]'::jsonb, 20),
    (v_n5, 1, '手工验收用例',
     '用 curl/浏览器覆盖主路径。',
     'HTTP 服务验收：用 curl 与浏览器编写可复现测试用例',
     '["冒烟用例","边界用例","405/404","并发轻测"]'::jsonb, 25);
END $$;
