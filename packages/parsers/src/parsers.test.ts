// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { extractCandidateFromElement, parseJobPage } from "./index";

describe("job page parsers", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
  });

  it("parses a Nowcoder job page", () => {
    document.body.innerHTML = `
      <main>
        <h1 class="job-title">Java 后端开发工程师</h1>
        <a class="company-name">星海科技</a>
        <span class="job-address">上海·浦东新区</span>
        <span class="job-salary">20-30K</span>
        <p>2027 届校园招聘</p>
      </main>`;
    const parsed = parseJobPage(document, "https://www.nowcoder.com/jobs/detail/1001?utm_source=feed");
    expect(parsed).toMatchObject({
      company: "星海科技",
      role: "Java 后端开发工程师",
      city: "上海",
      recruitmentType: "校招",
      channel: "牛客",
      source: { site: "nowcoder", parser: "nowcoder-v1" }
    });
  });

  it("parses a BOSS job page", () => {
    document.body.innerHTML = `
      <section class="job-banner">
        <h1 class="name">Java开发工程师</h1>
        <span class="salary">18-25K·14薪</span>
        <p class="job-info">深圳·南山区</p>
      </section>
      <aside class="company-info"><a class="name">云杉网络</a></aside>
      <p>社会招聘，3-5年</p>`;
    const parsed = parseJobPage(document, "https://www.zhipin.com/job_detail/abc.html");
    expect(parsed).toMatchObject({
      company: "云杉网络",
      role: "Java开发工程师",
      city: "深圳",
      recruitmentType: "社招",
      channel: "BOSS 直聘",
      source: { site: "boss" }
    });
  });

  it("prefers structured JobPosting data on company sites", () => {
    document.head.innerHTML = `<script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "JobPosting",
      title: "后端研发实习生",
      hiringOrganization: { name: "远山机器人" },
      employmentType: "INTERN",
      jobLocation: { address: { addressLocality: "杭州" } }
    })}</script>`;
    const parsed = parseJobPage(document, "https://careers.example.com/jobs/42");
    expect(parsed).toMatchObject({
      company: "远山机器人",
      role: "后端研发实习生",
      city: "杭州",
      recruitmentType: "实习",
      channel: "企业官网",
      source: { site: "company", parser: "jsonld-job-posting-v1" }
    });
    expect(parsed.confidence.company).toBe("high");
  });

  it("returns selectable candidates on a multi-position application history page", () => {
    document.body.innerHTML = `
      <main>
        <h1>2027届应届生校园招聘</h1>
        <article><h2>AI全栈工程师</h2></article>
        <article><h2>应用工程师</h2></article>
      </main>`;
    const parsed = parseJobPage(document, "https://careers.oppo.com/university/oppo/center/history/");
    expect(parsed.company).toBe("OPPO");
    expect(parsed.role).toBe("AI全栈工程师");
    expect(parsed.candidates?.map((candidate) => candidate.role)).toEqual(["AI全栈工程师", "应用工程师"]);
    expect(parsed.diagnostics[0]).toContain("2 个职位候选");
  });

  it("parses OPPO application cards whose job titles are ordinary div elements", () => {
    document.body.innerHTML = `
      <main>
        <h1>2027届应届生校园招聘</h1>
        <section>
          <div><span>AI全栈工程师</span><span>应届生</span><span>软件类</span></div>
          <div>意向岗位：第一意向</div><div>意向城市：深圳市、南京市</div>
          <div><span>简历投递</span><span>筛选</span><span>待评估</span><span>面试</span><span>Offer</span></div>
        </section>
        <section>
          <div><span>应用工程师</span><span>应届生</span><span>软件类</span></div>
          <div>意向岗位：第二意向</div><div>意向城市：深圳市</div>
          <div><span>简历投递</span><span>筛选</span><span>待评估</span><span>面试</span><span>Offer</span></div>
        </section>
      </main>`;
    const parsed = parseJobPage(document, "https://careers.oppo.com/university/oppo/center/history/");
    expect(parsed.candidates).toEqual([
      expect.objectContaining({ role: "AI全栈工程师", cities: ["深圳", "南京"], recruitmentType: "校招", status: "简历筛选" }),
      expect.objectContaining({ role: "应用工程师", cities: ["深圳"], recruitmentType: "校招", status: "简历筛选" })
    ]);
    expect(parsed.cityOptions).toEqual(["深圳", "南京"]);
  });

  it("extracts a labeled city from a generic company career page", () => {
    document.body.innerHTML = `<main><h1>后端开发工程师</h1><p>工作地点：上海市·浦东新区</p></main>`;
    const parsed = parseJobPage(document, "https://careers.example.com/jobs/42");
    expect(parsed.city).toBe("上海");
    expect(parsed.confidence.city).toBe("medium");
  });

  it("does not choose a city when an application list contains different locations", () => {
    document.body.innerHTML = `<main><h1>申请记录</h1><article>意向城市：深圳市、南京市</article><article>意向城市：上海市</article></main>`;
    const parsed = parseJobPage(document, "https://careers.oppo.com/university/oppo/center/history/");
    expect(parsed.city).toBeUndefined();
    expect(parsed.diagnostics[0]).toContain("多个不同城市");
  });

  it("returns selectable job and city candidates from a Baidu application list", () => {
    document.body.innerHTML = `
      <header><h1>百度校园招聘</h1></header>
      <main>
        <h2>投递记录 - 2条</h2>
        <div><div><div>深圳-全栈开发工程师(J103964)</div><div>深圳市　投递时间：2026-08-11</div><div>投递简历　简历筛选　面试　OFFER评估　入职</div></div></div>
        <div><div><div>后端开发实习生（J98130）</div><span>未通过</span><div>北京市　推荐人：已脱敏　投递时间：2026-03-10</div><div>投递简历　简历初筛</div></div></div>
      </main>`;
    const parsed = parseJobPage(document, "https://talent.baidu.com/jobs/center");
    expect(parsed.company).toBe("百度");
    expect(parsed.role).toBe("全栈开发工程师");
    expect(parsed.city).toBe("深圳");
    expect(parsed.appliedAt).toBe("2026-08-11");
    expect(parsed.candidates).toEqual([
      expect.objectContaining({ id: "job-J103964", role: "全栈开发工程师", cities: ["深圳"], status: "已投递", appliedAt: "2026-08-11", recruitmentType: "校招" }),
      expect.objectContaining({ id: "job-J98130", role: "后端开发实习生", cities: ["北京"], status: "已拒绝", appliedAt: "2026-03-10", recruitmentType: "实习" })
    ]);
    expect(parsed.source.parser).toBe("baidu-job-center-v2");
    expect(parsed.diagnostics[0]).toContain("2 个职位");
  });

  it("keeps candidate identity stable and ignores hidden duplicate templates", () => {
    document.head.innerHTML = "<title>百度校园招聘</title>";
    document.body.innerHTML = `
      <header>百度校园招聘</header>
      <main>
        <div><section><div>后端开发实习生（J98130）</div><div>北京市 投递时间：2026-03-10</div></section></div>
        <template><div>重复模板工程师（J98130）</div></template>
        <div><section><div>深圳-全栈开发工程师(J103964)</div><div>深圳市 投递时间：2026-08-11</div></section></div>
      </main>`;
    const parsed = parseJobPage(document, "https://talent.baidu.com/jobs/center");
    expect(parsed.candidates?.map((candidate) => candidate.id)).toEqual(["job-J98130", "job-J103964"]);
    expect(parsed.candidates).toHaveLength(2);
  });

  it("does not turn Baidu profile names and navigation headings into job candidates", () => {
    document.head.innerHTML = "<title>百度校园招聘</title>";
    document.body.innerHTML = `
      <header><h1>百度校园招聘</h1><nav><h3>个人中心</h3><h3>校园招聘</h3></nav></header>
      <main>
        <section class="profile-card">
          <h2>候选人姓名</h2><div>国籍/地区 中国</div><div>移动电话 138****0000</div><div>电子邮件 user@example.com</div>
        </section>
        <section><h2>我的简历</h2><div>查看简历</div></section>
        <section><h2>投递记录 - 2条</h2>
          <article><div>深圳-全栈开发工程师(J103964)</div><div>深圳市 投递时间：2026-08-11</div></article>
          <article><div>后端开发实习生（J98130）</div><div>北京市 投递时间：2026-03-10</div></article>
        </section>
      </main>`;
    const parsed = parseJobPage(document, "https://talent.baidu.com/jobs/center");
    expect(parsed.candidates?.map((candidate) => candidate.role)).toEqual(["全栈开发工程师", "后端开发实习生"]);
  });

  it("parses NetEase Games application records without treating personal-center navigation as jobs", () => {
    document.head.innerHTML = "<title>网易互娱校招官网</title>";
    document.body.innerHTML = `
      <header><nav>首页 应届生 精英实习生 招聘动态 培训发展 关于互娱 个人中心</nav></header>
      <aside><a>应聘记录</a><a>消息通知</a><a>我的简历</a><a>我的收藏</a></aside>
      <main>
        <h1>我的应聘</h1>
        <div class="application-card" data-application-id="ap-1">
          <div><span>投递职位：</span><strong>游戏系统策划</strong></div>
          <div><span>工作地点：</span><span>广州市</span></div>
          <div><span>申请时间：</span><time>2026-08-09</time></div>
          <div><span>当前状态：</span><b>初筛中</b></div>
        </div>
        <div class="application-card" data-application-id="ap-2">
          <div><span>职位名称</span><span>技术美术实习生</span></div>
          <div><span>职位地点</span><span>杭州市、上海市</span></div>
          <div><span>投递时间：</span><span>2026/08/10</span></div>
          <div><span>申请状态：</span><span>待面试</span></div>
        </div>
      </main>`;

    const parsed = parseJobPage(document, "https://campus.game.163.com/app/personal/apply");
    const truth = [
      { role: "游戏系统策划", cities: ["广州"], appliedAt: "2026-08-09", status: "简历筛选" },
      { role: "技术美术实习生", cities: ["杭州", "上海"], appliedAt: "2026-08-10", status: "一面" }
    ];
    expect(parsed).toMatchObject({ company: "网易互娱", recruitmentType: "校招", channel: "企业官网" });
    expect(parsed.candidates).toHaveLength(truth.length);
    truth.forEach((expected, index) => expect(parsed.candidates?.[index]).toEqual(expect.objectContaining(expected)));
    expect(parsed.candidates?.some((candidate) => /个人中心|我的简历|应聘记录/.test(candidate.role))).toBe(false);
    expect(parsed.source.parser).toBe("netease-game-application-v1");
  });

  it("prefers labeled NetEase application fields over campaign names and recruiting entrances", () => {
    document.head.innerHTML = "<title>网易互娱校招官网</title>";
    document.body.innerHTML = `
      <header><nav><a>精英实习生</a><a>2027届互娱实习生项目</a></nav></header>
      <main>
        <section><h2>网易互娱日常实习生招聘</h2><a>AI应用开发工程师</a></section>
        <div class="application-card">
          <h3>2027届互娱实习生项目</h3>
          <div><span>投递职位：</span><span>平台开发工程师（平台产品）</span></div>
          <div><span>工作地点：</span><span>广州市</span></div>
          <div><span>投递时间：</span><span>2026-03-11</span></div>
          <div><span>当前状态：</span><span>已投递</span></div>
        </div>
        <div class="application-card">
          <h3>网易互娱日常实习生招聘</h3>
          <div><span>职位名称</span><span>AI应用工程师</span></div>
          <div><span>职位地点</span><span>杭州市</span></div>
          <div><span>申请时间</span><span>2026-08-10</span></div>
          <div><span>申请状态</span><span>初筛中</span></div>
        </div>
      </main>`;

    const parsed = parseJobPage(document, "https://campus.game.163.com/app/personal/apply");
    expect(parsed.candidates).toEqual([
      expect.objectContaining({ role: "平台开发工程师（平台产品）", cities: ["广州"], appliedAt: "2026-03-11" }),
      expect.objectContaining({ role: "AI应用工程师", cities: ["杭州"], appliedAt: "2026-08-10", status: "简历筛选" })
    ]);
    expect(parsed.candidates?.some((candidate) => /项目|招聘|精英实习生/.test(candidate.role))).toBe(false);
  });

  it("parses the real NetEase personal-application card hierarchy", () => {
    document.head.innerHTML = "<title>网易互娱校招官网</title>";
    document.body.innerHTML = `
      <header><nav>首页 应届生 精英实习生 招聘动态 个人中心</nav></header>
      <main class="p-personal-apply-content">
        <div class="m-personal-apply-item"><div class="top"><div class="top-position"><span class="title mr-8">平台开发工程师（平台产品）</span><span class="tag">内推</span><span class="tag volunteer">第二志愿</span><div class="title-m">2027届互娱实习生项目 | <span class="title-s">投递时间：2026-03-11 12:18:33</span></div></div><div class="top-status"><span>应聘状态：</span>笔试不通过</div></div></div>
        <div class="m-personal-apply-item"><div class="top"><div class="top-position"><span class="title mr-8">AI应用开发工程师</span><span class="tag">内推</span><div class="title-m">2027届互娱实习生项目 | <span class="title-s">投递时间：2026-03-10 02:02:17</span></div></div><div class="top-status"><span>应聘状态：</span>筛选不通过</div></div></div>
        <div class="m-personal-apply-item"><div class="top"><div class="top-position"><span class="title mr-8">AI应用工程师</span><span class="tag">内推</span><div class="title-m">网易互娱2027届校园招聘 | <span class="title-s">投递时间：2026-08-10 23:49:17</span></div></div><div class="top-status"><span>应聘状态：</span>等待筛选结果</div></div></div>
        <div class="m-personal-apply-item"><div class="top"><div class="top-position"><span class="title mr-8">平台开发工程师（平台产品）</span><span class="tag">内推</span><div class="title-m">网易互娱2027届校园招聘 | <span class="title-s">投递时间：2026-08-10 23:50:45</span></div></div><div class="top-status"><span>应聘状态：</span>等待筛选结果</div></div></div>
      </main>`;

    const parsed = parseJobPage(document, "https://campus.game.163.com/app/personal/apply");
    expect(parsed.candidates).toEqual([
      expect.objectContaining({ role: "平台开发工程师（平台产品）", appliedAt: "2026-03-11", recruitmentType: "实习", status: "已拒绝" }),
      expect.objectContaining({ role: "AI应用开发工程师", appliedAt: "2026-03-10", recruitmentType: "实习", status: "已拒绝" }),
      expect.objectContaining({ role: "AI应用工程师", appliedAt: "2026-08-10", recruitmentType: "校招", status: "简历筛选" }),
      expect.objectContaining({ role: "平台开发工程师（平台产品）", appliedAt: "2026-08-10", recruitmentType: "校招", status: "简历筛选" })
    ]);
    expect(parsed.candidates?.every((candidate) => candidate.cities.length === 0)).toBe(true);
  });

  it("isolates cities inside generic repeated application cards", () => {
    document.body.innerHTML = `
      <main>
        <h1>申请记录</h1>
        <section><h2>平台研发工程师</h2><div>意向城市：深圳市、南京市</div></section>
        <section><h2>产品运营实习生</h2><div>意向城市：北京市</div></section>
      </main>`;
    const parsed = parseJobPage(document, "https://careers.example.com/applications");
    expect(parsed.candidates).toEqual([
      expect.objectContaining({ role: "平台研发工程师", cities: ["深圳", "南京"] }),
      expect.objectContaining({ role: "产品运营实习生", cities: ["北京"], recruitmentType: "实习" })
    ]);
  });

  it("collects cities from multiple JSON-LD job locations", () => {
    document.head.innerHTML = `<script type="application/ld+json">${JSON.stringify({
      "@type": "JobPosting",
      title: "平台研发工程师",
      hiringOrganization: { name: "示例科技" },
      jobLocation: [
        { address: { addressLocality: "深圳市" } },
        { address: { addressRegion: "北京市" } }
      ]
    })}</script>`;
    const parsed = parseJobPage(document, "https://careers.example.com/jobs/88");
    expect(parsed.city).toBe("深圳、北京");
  });

  it("discovers an unknown application list from repeated semantic cards without relying on its URL", () => {
    document.body.innerHTML = `
      <main>
        <div role="list">
          <div role="listitem"><div data-position-name>数据智能</div><div><span>工作地点：</span><span>杭州</span></div></div>
          <div role="listitem"><div data-position-name>商业洞察</div><div><span>工作地点：</span><span>成都</span></div></div>
        </div>
      </main>`;
    const parsed = parseJobPage(document, "https://hire.example.net/member/deliveries");
    expect(parsed.candidates).toEqual([
      expect.objectContaining({ role: "数据智能", cities: ["杭州"] }),
      expect.objectContaining({ role: "商业洞察", cities: ["成都"] })
    ]);
  });

  it("parses a user-selected opaque card even when automatic boundary discovery has no labels", () => {
    document.body.innerHTML = `<main><div id="opaque"><b>量化策略</b><span data-city="杭州">杭州</span></div></main>`;
    const selected = extractCandidateFromElement(document.querySelector("b")!, {
      company: "示例公司",
      pageUrl: "https://hire.example.net/opaque"
    });
    expect(selected).toEqual(expect.objectContaining({ role: "量化策略", cities: ["杭州"] }));
  });

  it("does not infer Offer from a future-stage process label", () => {
    document.body.innerHTML = `<main><article><h2>平台工程师</h2><div>工作地点：苏州</div><div>已投递　筛选　面试　Offer　入职</div></article></main>`;
    const parsed = parseJobPage(document, "https://hire.example.net/applications");
    expect(parsed.candidates?.[0]).toEqual(expect.objectContaining({ role: "平台工程师", status: "已投递" }));
  });
});
