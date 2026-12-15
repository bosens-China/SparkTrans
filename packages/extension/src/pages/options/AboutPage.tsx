import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Card } from '@/src/components/ui/card';
import { ClockIcon, GlobeIcon, LayersIcon, PromptIcon, ShieldIcon } from '@/src/components/ui/icons';
import logo from '@/assets/logo.svg';
import { ListRow, SectionList } from '@/src/components/ui/list';

const SITE_URLS = {
  home: 'https://bosens-china.github.io/SparkTrans/zh/',
  privacy: 'https://bosens-china.github.io/SparkTrans/zh/privacy/',
  github: 'https://github.com/bosens-China/SparkTrans',
  issues: 'https://github.com/bosens-China/SparkTrans/issues',
} as const;

export function AboutPage() {
  return (
    <div className="flex flex-col gap-5">
      <Card className="flex items-start gap-4">
        <img src={logo} alt="" className="h-11 w-11 shrink-0" />
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-[var(--text)]">SparkTrans</h2>
            <Badge>Chrome MV3</Badge>
            <Badge variant="success">纯前端本地运行</Badge>
            <Badge>MIT 开源</Badge>
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            SparkTrans 是一款面向技术文章与新闻阅读的纯前端 Chrome 扩展。支持一键原地翻译、Markdown 全屏沉浸阅读与网页
            AI 聊天，不依赖任何公网中转服务；也可选配本机助手 <code className="font-mono">npx sparktrans-bridge</code>{' '}
            接入 ChatGPT 套餐额度。
          </p>
        </div>
      </Card>

      <SectionList>
        <ListRow
          icon={<LayersIcon className="h-4 w-4" />}
          title="整篇连贯翻译调度"
          description="以模型上下文长度的一半为预算阈值：整篇文章不超过预算时不切分直接发送，保留完整上下文；超出时按广度均分并发发送。"
        />
        <ListRow
          icon={<PromptIcon className="h-4 w-4" />}
          title="三套中文内置提示词 + XML 安全注入"
          description="一键翻译（简化 HTML 输入、按标签 ID 回填 JSONL 译文）、沉浸阅读（Markdown 直出流式）与网页 AI 聊天各自独立，用户提示词通过 <user> 标签安全注入，自定义目标语言、翻译风格与回答方式。"
        />
        <ListRow
          icon={<ShieldIcon className="h-4 w-4" />}
          title="本地存储与隐私"
          description="API Key、模型配置、翻译缓存、AI 聊天记录与 Token 用量全部保存在浏览器本地存储（chrome.storage.local 与 IndexedDB），不收集任何用户数据。"
          right={
            <Button asChild size="sm">
              <a href={SITE_URLS.privacy} target="_blank" rel="noopener noreferrer">
                隐私政策
              </a>
            </Button>
          }
        />
        <ListRow
          icon={<ClockIcon className="h-4 w-4" />}
          title="后台任务抗刷新"
          description="通过 Chrome Offscreen Worker 在后台独立调度请求，网页刷新或短暂关闭标签页不会中断正在进行的翻译任务。"
        />
        <ListRow
          icon={<GlobeIcon className="h-4 w-4" />}
          title="项目主页与反馈"
          description="基于 MIT 许可证开源，欢迎查阅源码、了解隐私说明或提交使用建议。"
          right={
            <>
              <Button asChild size="sm">
                <a href={SITE_URLS.home} target="_blank" rel="noopener noreferrer">
                  项目主页
                </a>
              </Button>
              <Button asChild size="sm" variant="secondary">
                <a href={SITE_URLS.github} target="_blank" rel="noopener noreferrer">
                  GitHub
                </a>
              </Button>
              <Button asChild size="sm" variant="ghost">
                <a href={SITE_URLS.issues} target="_blank" rel="noopener noreferrer">
                  反馈
                </a>
              </Button>
            </>
          }
        />
      </SectionList>
    </div>
  );
}
