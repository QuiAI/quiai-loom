<script setup lang="ts">
import { computed, ref } from 'vue'
import { withBase } from 'vitepress'

const features = [
  {
    label: 'WORKSPACE', title: '多仓工作台', icon: 'M3 5h7l2 3h9v12H3z M7 12h10 M7 16h6',
    description: '把前端、后端等仓库放进同一工作区。切换当前仓库查看待办和已启用工具，逐仓核对本地服务。',
    links: [['连接多个仓库', 'guide/getting-started.html#multi-repo'], ['按岗位选插件', 'guide/roles.html']],
  },
  {
    label: 'SOURCES', title: '任务与资料', icon: 'M4 3h16v18H4z M8 8h8 M8 12h8 M8 16h5',
    description: '查看飞书任务和表格记录，按页面保存蓝湖原型。为每个来源单独设置拉取间隔，离线也能查阅已保存的页面。',
    links: [['飞书', 'guide/harness-workflow.html'], ['蓝湖原型', 'plugins/lanhu.html'], ['接口文档', 'guide/source-setup.html']],
  },
  {
    label: 'KNOWLEDGE', title: 'Agent 与项目知识', icon: 'M9 4v5m6-5v5M6 9h12v2a6 6 0 0 1-12 0zm6 8v4',
    description: '让 Agent 读回你刚创建的待办。查库用法时按依赖检索文档，梳理项目关系时按需构建知识图谱。',
    links: [['AI 接入', 'guide/ai-agents.html'], ['Context7', 'plugins/context7.html'], ['Graphify', 'plugins/graphify.html']],
  },
  {
    label: 'DIAGNOSTICS', title: '代码与运行验证', icon: 'M2 4h20v16H2z M6 9l3 3-3 3 M12 15h5',
    description: '在仓库外运行前端类型和 lint 检查，核对本轮覆盖范围。也可以读取 Flutter 会话异常或验证网页与桌面界面。',
    links: [['前端诊断', 'guide/state-machines.html'], ['Flutter / Dart', 'plugins/flutter-dart.html'], ['Web / Electron', 'plugins/web-electron-verify.html']],
  },
  {
    label: 'OBSERVABILITY', title: '故障排查', icon: 'M2 12h5l3-8 4 16 3-8h5',
    description: '从 Sentry 的最新事件核对异常现场，用 DBHub 只读查看数据库结构。遇到本地端口冲突时，查找占用进程。',
    links: [['Sentry', 'plugins/sentry.html'], ['DBHub', 'plugins/dbhub.html'], ['端口雷达', 'plugins/port-radar.html']],
  },
  {
    label: 'GIT SAFETY', title: '并行开发与快照', icon: 'M12 2l9 4v6q0 6-9 10-9-4-9-10V6z M8 12l3 3 5-6',
    description: '多人或多个 Agent 同时改代码前，检查文件租约和不同工作树的重叠路径。重构前为已跟踪的改动创建安全快照。',
    links: [['Git 安全', 'guide/modules.html'], ['CLI 与 MCP 对照', 'reference/capabilities.html']],
  },
] as const

const agents = [
  {
    name: 'Codex', title: 'OpenAI Codex',
    description: '通过 MCP 调用工作区工具，在 apply_patch 编辑后触发 Hook 检查。',
    paths: ['~/.codex/config.toml', '~/.codex/hooks.json'],
  },
  {
    name: 'Claude Code', title: 'Claude Code',
    description: '通过 MCP 接入工作区，在编辑或写入文件后触发 Hook 检查。',
    paths: ['~/.claude.json', '~/.claude/settings.json'],
  },
  {
    name: 'Cursor', title: 'Cursor',
    description: '自动同步会在 Cursor 的 MCP 配置中注册 Loom 服务，让 Agent 调用项目工具。',
    paths: ['~/.cursor/mcp.json'],
  },
  {
    name: 'Antigravity', title: 'Google Antigravity',
    description: '分别配置 MCP 服务和 Hook，让 Agent 调用工作区工具并在编辑后检查代码。',
    paths: ['~/.gemini/config/mcp_config.json', '~/.gemini/config/hooks.json'],
  },
  {
    name: 'WorkBuddy', title: 'WorkBuddy',
    description: '合并用户级 MCP 服务，不写入编辑 Hooks。需要固定仓库时，在目标目录执行 shadow-check setup workbuddy --project .。',
    paths: ['~/.workbuddy/mcp.json'],
  },
  {
    name: 'DeepSeek', title: 'DeepSeek Harness',
    description: '通过 Cordis 加载 Loom MCP。自动接入跟随当前工作区，同时处理多个仓库时可分别生成 DSH 启动配置。',
    paths: ['~/.dsh/cordis.patch.yml'],
  },
]
const selected = ref(0)
const agent = computed(() => agents[selected.value]!)
const open = ref(false)
const menu = ref<HTMLButtonElement>()

function closeMenu() {
  if (!open.value) return
  open.value = false
  menu.value?.focus()
}

function move(event: KeyboardEvent, i: number) {
  const count = agents.length
  const keys: Record<string, number> = {
    ArrowLeft: (i + count - 1) % count,
    ArrowRight: (i + 1) % count,
    Home: 0,
    End: count - 1,
  }
  const next = keys[event.key]
  if (next === undefined) return
  event.preventDefault()
  selected.value = next
  document.getElementById('tool-' + next)?.focus()
}
</script>

<template>
  <div id="top" class="landing" @keydown.esc="closeMenu">
    <header>
      <div class="wrap nav">
        <a href="#top" class="brand">
          <svg class="mark" viewBox="0 0 42 40" fill="none" aria-hidden="true">
            <g stroke="currentColor" stroke-width="2.6">
              <path d="m12 4 17 0 9 15-9 16H12L3 19Z"/>
              <path d="M12 4 21 19l17 0M12 35l9-16M8 12l9 15h16m-25 0 9-15h16"/>
            </g>
          </svg>
          <span>Quiteer Loom</span>
        </a>
        <nav aria-label="主导航">
          <a href="#overview">项目概览</a>
          <a href="#features">核心能力</a>
          <a href="#connect">接入指南</a>
          <a :href="withBase('/plugins/')">插件目录</a>
          <a :href="withBase('/guide/getting-started.html')">文档</a>
        </nav>
        <a class="git" href="https://github.com/TaiAiAc/quiteer-loom">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path fill="currentColor" stroke="none" d="M12 .8a11.2 11.2 0 0 0-3.54 21.83c.56.1.77-.24.77-.54v-2.1c-3.13.68-3.8-1.33-3.8-1.33-.51-1.3-1.25-1.64-1.25-1.64-1.02-.7.08-.69.08-.69 1.13.08 1.72 1.16 1.72 1.16 1 1.72 2.63 1.22 3.27.93.1-.73.39-1.22.71-1.5-2.5-.28-5.12-1.25-5.12-5.54 0-1.23.44-2.23 1.15-3.02-.12-.28-.5-1.42.11-2.96 0 0 .94-.3 3.08 1.15a10.8 10.8 0 0 1 5.6 0c2.15-1.45 3.08-1.15 3.08-1.15.61 1.54.23 2.68.11 2.96.72.79 1.15 1.79 1.15 3.02 0 4.3-2.63 5.25-5.13 5.53.4.35.76 1.03.76 2.08v3.1c0 .3.2.65.78.54A11.2 11.2 0 0 0 12 .8Z"/>
          </svg>
          <span>GitHub</span>
        </a>
        <button class="menu" ref="menu" @click="open = !open" :aria-label="open ? '关闭导航' : '打开导航'" :aria-expanded="open" aria-controls="mobile">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 7h18M3 12h18M3 17h18"/>
          </svg>
        </button>
      </div>
      <nav id="mobile" :hidden="!open" @click="open = false" aria-label="移动导航">
        <a href="#overview">项目概览</a>
        <a href="#features">核心能力</a>
        <a href="#connect">接入指南</a>
        <a :href="withBase('/plugins/')">插件目录</a>
        <a :href="withBase('/guide/getting-started.html')">文档</a>
      </nav>
    </header>
    <main class="wrap">
      <section id="overview" aria-labelledby="title">
        <div class="hero">
          <div class="graph" aria-hidden="true">
          </div>
          <div class="hero-art">
            <img :src="withBase('/copper-weave.webp')"  alt="" fetchpriority="high">
          </div>
          <i class="pin tl">
          </i>
          <i class="pin tr">
          </i>
          <i class="pin bl">
          </i>
          <i class="pin br">
          </i>
          <div class="hero-copy">
            <div class="eyebrow">
              <span class="dash">
              </span> OPEN SOURCE · DESKTOP + CLI</div>
            <h1 id="title">Quiteer<br>
              <em>Loom</em>
              <span class="period">.</span>
            </h1>
            <h2>面向 AI Agent 的本地开发工作台</h2>
            <p>在一个工作区管理多个仓库，从 12 个插件中按需选择。<br class="desktop"> 让 Agent 通过 CLI 和 MCP 读取待办、核对资料、检查代码。</p>
            <div class="actions">
              <a class="primary" href="https://github.com/TaiAiAc/quiteer-loom/releases/latest">
                <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>
                </svg>下载桌面端</a>
              <a class="secondary" :href="withBase('/guide/getting-started.html')">
                <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M3 5c4-1 6-1 9 1 3-2 5-2 9-1v14c-3-1-6-1-9 1-3-2-6-2-9-1zM12 6v14"/>
                </svg>阅读文档</a>
            </div>
          </div>
        </div>
        <div class="specs">
          <div>
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 5 9 5 9-5"/>
            </svg>
            <span>
              <small>桌面框架</small>
              <b>Tauri 2 + Vue 3</b>
            </span>
          </div>
          <div>
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="2" y="4" width="20" height="16" rx="3"/>
              <path d="m6 9 3 3-3 3m6 0h5"/>
            </svg>
            <span>
              <small>原生命令行</small>
              <b>Rust CLI</b>
            </span>
          </div>
          <div>
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M9 4v5m6-5v5M6 9h12v2a6 6 0 0 1-12 0zm6 8v4"/>
            </svg>
            <span>
              <small>Agent 协议</small>
              <b>MCP</b>
            </span>
          </div>
          <div>
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="7" cy="5" r="2.5"/>
              <circle cx="17" cy="7" r="2.5"/>
              <circle cx="7" cy="19" r="2.5"/>
              <path d="M7 8v8m0-3c6 0 10-1 10-4"/>
            </svg>
            <span>
              <small>开源许可</small>
              <b>MIT License</b>
            </span>
          </div>
        </div>
      </section>
      <section id="features">
        <div class="heading">
          <span class="dash">
          </span>
          <h2>核心能力</h2>
          <span class="en">Capabilities</span>
        </div>
        <div class="cards">
          <article v-for="feature in features" :key="feature.label" class="feature">
            <div class="card-top">
              <span class="iconbox">
                <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path :d="feature.icon" />
                </svg>
              </span>
              <span class="mono">{{ feature.label }}</span>
            </div>
            <h3>{{ feature.title }}</h3>
            <p>{{ feature.description }}</p>
            <div class="feature-links">
              <a v-for="[label, path] in feature.links" :key="path" class="text-link"
                :href="withBase('/' + path)">{{ label }}</a>
            </div>
          </article>
        </div>
      </section>
      <section id="connect">
        <div class="heading">
          <span class="dash">
          </span>
          <h2>接入指南</h2>
          <span class="en">Quick start</span>
        </div>
        <div class="connect-box">
          <div class="how">
            <h3>连接你的第一个项目</h3>
            <ol>
              <li>从发行页下载适合当前系统的桌面端。</li>
              <li>在「工作区管理」新建工作区，确认仓库显示「本地服务已连接」。</li>
              <li>在「插件市场」为目标仓库启用「AI 接入」，在「AI 客户端」找到所用工具，点「接入」后重连 MCP。</li>
            </ol>
            <a class="text-link" :href="withBase('/guide/ai-agents.html')">阅读完整接入指南</a>
          </div>
          <div class="agents">
            <div class="tabs" role="tablist" aria-label="选择 AI 工具">
              <button v-for="(item, i) in agents" :key="item.name" :id="'tool-' + i" role="tab"  aria-controls="agent-panel" :aria-selected="selected === i" :tabindex="selected === i ? 0 : -1"  @click="selected = i" @keydown="move($event, i)">{{ item.name }}</button>
            </div>
            <div id="agent-panel" role="tabpanel" tabindex="0" aria-live="polite" :aria-labelledby="'tool-' + selected">
              <h3>{{ agent.title }}</h3>
              <p>{{ agent.description }}</p>
              <code v-for="path in agent.paths" :key="path">{{ path }}</code>
            </div>
          </div>
        </div>
      </section>
    </main>
    <footer class="wrap">
      <a href="#top" class="brand">
        <svg class="mark" viewBox="0 0 42 40" fill="none" aria-hidden="true">
          <g stroke="currentColor" stroke-width="2.6">
            <path d="m12 4 17 0 9 15-9 16H12L3 19Z"/>
            <path d="M12 4 21 19l17 0M12 35l9-16M8 12l9 15h16m-25 0 9-15h16"/>
          </g>
        </svg>Quiteer Loom</a>
      <div>
        <a :href="withBase('/guide/roles.html')">按岗位上手</a>
        <a :href="withBase('/guide/getting-started.html#install-cli')">独立 CLI</a>
        <a :href="withBase('/guide/troubleshooting.html')">排错</a>
        <a href="https://github.com/TaiAiAc/quiteer-loom">源代码</a>
        <a href="https://github.com/TaiAiAc/quiteer-loom/releases">发行记录</a>
        <a href="https://github.com/TaiAiAc/quiteer-loom/issues">反馈问题</a>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.landing { color-scheme: dark; --bg: #141413; --panel: #1a1a18; --line: #373632; --text: #f4f2ec; --muted: #b6b3ab; --accent: #f5aa80; --mono: "IBM Plex Mono",ui-monospace,SFMono-Regular,Consolas,monospace }
* { box-sizing: border-box }
.landing { line-height: normal; min-height: 100vh; margin: 0; background: var(--bg); color: var(--text); font-family: "Inter","PingFang SC","Microsoft Yahei",Arial,sans-serif; -webkit-font-smoothing: antialiased }
a { color: inherit; text-decoration: none }
button { font: inherit }
a:focus-visible,button:focus-visible { outline: 2px solid var(--accent); outline-offset: 5px }
.wrap { width: min(1360px,92%); margin: auto }
header { border-bottom: 1px solid var(--line) }
.nav { height: 76px; display: flex; align-items: center; gap: 38px }
.brand { display: inline-flex; align-items: center; gap: 10px; font-size: 21px; font-weight: 650; letter-spacing: -.8px }
.mark { width: 31px; height: 33px; color: var(--accent) }
nav { display: flex; gap: 34px }
.nav nav { margin-left: auto }
nav a,.git { font-size: 14px }
.nav nav a { color: var(--muted) }
nav a:hover,.nav nav a:hover,footer a:hover { color: var(--accent) }
.icon { width: 19px; height: 19px; flex: none }
.git,.menu { display: inline-flex; align-items: center; gap: 9px; border: 1px solid #4e4b45; padding: 9px 16px; border-radius: 5px }
.git:hover,.secondary:hover { background: #30302b }
.menu,#mobile[hidden] { display: none }
main { padding-top: 26px }
.hero { position: relative; isolation: isolate; overflow: hidden; border: 1px solid var(--line); background: radial-gradient(ellipse at 78% 49%,#29221d 0,#1b1b18 41%,#191a17 71%); border-radius: 7px 7px 0 0; min-height: 490px; display: flex; align-items: center }
.graph { z-index: -2; position: absolute; inset: 0; background-image: linear-gradient(#d9c3a40d 1px,transparent 1px),linear-gradient(90deg,#d9c3a40d 1px,transparent 1px); background-size: 42px 42px; mask-image: linear-gradient(90deg,#0005,#000 72%) }
.hero-copy { position: relative; z-index: 1; padding: 43px 0 43px 5.3%; width: 55% }
.eyebrow,.mono,.en { font-family: var(--mono) }
.eyebrow { display: flex; align-items: center; gap: 11px; color: var(--accent); font-size: 12px; letter-spacing: 1.9px; font-weight: 600 }
.dash { display: inline-block; width: 24px; height: 2px; background: var(--accent) }
h1,h2,h3,p { margin: 0 }
h1 { font-family: "Inter","Helvetica Neue",Arial,sans-serif; font-size: clamp(5.2rem,7.7vw,7.4rem); line-height: .88; letter-spacing: -.07em; font-weight: 600; margin: 24px 0 21px }
h1 em { font-style: normal; color: var(--accent) }
.period { color: var(--accent) }
.hero h2 { font-size: clamp(1.15rem,1.55vw,1.5rem); font-weight: 550; letter-spacing: .01em }
.hero p,.feature p,.how li,.agents p { color: var(--muted); line-height: 1.75; font-size: 16px }
.hero p { margin-top: 10px }
.hero-art { position: absolute; z-index: -1; left: 48%; top: 2%; width: 50%; height: 96%; display: grid; place-items: center; pointer-events: none }
.hero-art img { width: 100%; height: 91%; max-height: 480px; object-fit: contain; transform: rotate(9deg); filter: drop-shadow(0 12px 18px #0006) }
.actions { display: flex; gap: 12px; margin-top: 25px }
.primary,.secondary { display: inline-flex; justify-content: center; align-items: center; gap: 9px; padding: 11px 19px; border-radius: 5px; font-size: 15px; font-weight: 580 }
.primary { background: var(--accent); color: #211b16 }
.primary:hover { background: #ffc59e }
.secondary { border: 1px solid #56534c; background: #24241f }
.pin { position: absolute; width: 10px; height: 10px; background: linear-gradient(#7e7769,#7e7769) center/1px 100% no-repeat,linear-gradient(#7e7769,#7e7769) center/100% 1px no-repeat }
.tl,.bl { left: 13px }
.tr,.br { right: 13px }
.tl,.tr { top: 13px }
.bl,.br { bottom: 13px }
.specs { display: grid; grid-template-columns: repeat(4,1fr); border: 1px solid var(--line); border-top: 0; border-radius: 0 0 7px 7px; background: #1c1c19; padding: 19px 0 }
.specs>div { display: flex; align-items: center; gap: 14px; padding-left: clamp(20px,4vw,70px); border-right: 1px solid var(--line) }
.specs>div:last-child { border: 0 }
.specs .icon { color: #c8b8a8; width: 21px; height: 21px }
.specs small,.specs b { display: block }
.specs small { font-size: 12px; color: var(--muted); margin-bottom: 6px }
.specs b { font-family: var(--mono); font-size: 14px; letter-spacing: .1px; font-weight: 500 }
#features,#connect { margin-top: 51px }
.heading { display: flex; align-items: center; gap: 14px; margin-bottom: 21px }
.heading h2 { font-size: clamp(1.55rem,2.1vw,2rem); letter-spacing: -.035em }
.heading .dash { width: 19px }
.en { font-size: 13px; color: #a7a299; border-left: 1px solid #555147; padding-left: 14px }
.cards { display: grid; grid-template-columns: repeat(3,1fr); gap: 16px }
.feature,.connect-box { border: 1px solid var(--line); background: var(--panel); border-radius: 7px }
.feature { padding: 25px; display: flex; flex-direction: column; align-items: flex-start }
.card-top { display: flex; align-items: center; gap: 12px; margin-bottom: 24px }
.iconbox { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 7px; background: #342921; color: var(--accent); border: 1px solid #5a4031 }
.iconbox svg { width: 22px; height: 22px }
.mono { font-size: 12px; letter-spacing: 1.4px; color: #b6a89c }
.feature h3,.how h3,.agents h3 { font-size: 22px; font-weight: 570 }
.feature p { margin: 10px 0 19px }
.text-link { font-size: 14px; color: var(--accent); border-bottom: 1px solid #8e644d; padding-bottom: 3px; align-self: flex-start }
.feature-links { display: flex; flex-wrap: wrap; gap: 10px 16px; margin-top: auto }
.connect-box { display: grid; grid-template-columns: 1fr 1.1fr; padding: 28px; gap: 40px }
.how ol { margin: 15px 0 22px; padding-left: 22px }
.how li { margin: 5px 0 }
.how li::marker { color: var(--accent); font-family: var(--mono) }
.agents { border: 1px solid var(--line); border-radius: 6px; overflow: hidden; background: #161614; min-width: 0 }
.tabs { display: flex; flex-wrap: wrap; border-bottom: 1px solid var(--line); background: #22221f }
.tabs button { border: 0; border-bottom: 2px solid transparent; background: none; color: var(--muted); padding: 13px 12px; font-size: 14px; cursor: pointer }
.tabs button[aria-selected=true] { color: var(--accent); border-bottom-color: var(--accent) }
#agent-panel { padding: 20px }
.agents p { margin: 8px 0 12px }
.agents code { font-size: 13px; color: #ead0b8; display: block; line-height: 1.8; overflow-wrap: anywhere }
footer.wrap { border-top: 1px solid var(--line); margin-top: 55px; padding: 24px 0 32px; display: flex; align-items: center; justify-content: space-between }
footer .brand { font-size: 17px }
footer .mark { width: 23px }
footer div { display: flex; flex-wrap: wrap; gap: 25px; color: var(--muted); font-size: 14px }

@media(min-width: 1500px) {
  .hero { min-height: 555px }
  .hero-art img { max-height: 515px }
}

@media(max-width: 900px) {
  .nav { gap: 22px }
  .hero { min-height: 450px }
  .hero-copy { width: 57%; padding-left: 4% }
  .hero-art { left: 52%; width: 46% }
  .desktop { display: none }
  .feature { padding: 20px }
  .specs>div { padding-left: 18px; gap: 9px }
  .connect-box { grid-template-columns: 1fr 1.25fr; gap: 20px }
}

@media(max-width: 700px) {
  .wrap { width: 92% }
  .nav { height: 63px; gap: 12px }
  .nav nav { display: none }
  .nav .git { margin-left: auto; padding: 7px 10px }
  .menu { display: inline-flex; color: var(--text); background: transparent; padding: 7px }
  .brand { font-size: 18px }
  .mark { width: 27px }
  #mobile { flex-wrap: wrap; justify-content: space-around; border-top: 1px solid var(--line); padding: 16px 5%; gap: 6px }
  main { padding-top: 15px }
  .hero { display: block; min-height: 0 }
  .hero-copy { width: 100%; padding: 30px 22px 26px }
  .hero-art { width: 41%; height: 140px; left: auto; right: 1%; top: 64px; opacity: .98 }
  .hero-art img { height: 100%; transform: rotate(8deg) }
  h1 { font-size: clamp(3rem,14vw,5.25rem); margin: 26px 0 24px }
  .eyebrow { font-size: 11px }
  .hero h2 { font-size: 1.18rem }
  .hero p { max-width: 520px }
  .specs { grid-template-columns: 1fr 1fr; padding: 4px 0 }
  .specs>div { margin: 9px 0; padding: 0 17px }
  .specs>div:nth-child(2) { border: 0 }
  .specs small { margin-bottom: 3px }
  .specs b { font-size: 13px }
  .cards,.connect-box { grid-template-columns: 1fr }
  .cards { gap: 12px }
  .card-top { margin-bottom: 17px }
  .connect-box { padding: 18px; gap: 25px }
  .tabs button { padding: 10px 8px; font-size: 13px }
  #features,#connect { margin-top: 33px }
  .actions { margin-top: 21px }
  .heading { margin-bottom: 16px }
  footer.wrap { align-items: flex-start; flex-direction: column; gap: 16px }
  footer div { gap: 12px; flex-wrap: wrap }
  .pin { width: 6px; height: 6px }
}

.how ol { list-style: decimal }
.menu { cursor: pointer }
@media(min-width: 701px) {
  #mobile { display: none }
}
@media(max-width: 700px) {
  .actions { flex-wrap: wrap; gap: 10px }
  .primary,.secondary { padding-inline: 12px }
}
</style>
