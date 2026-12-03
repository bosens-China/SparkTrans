import { Badge } from '@/src/components/ui/badge';
import { Card } from '@/src/components/ui/card';
import { ClockIcon, LayersIcon, PromptIcon, ShieldIcon, SparkIcon } from '@/src/components/ui/icons';
import { ListRow, SectionList } from '@/src/components/ui/list';

export function AboutPage() {
  return (
    <div className="flex flex-col gap-5">
      <Card className="flex items-start gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">
          <SparkIcon className="h-5 w-5" />
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-[var(--text)]">SparkTrans</h2>
            <Badge>Chrome MV3</Badge>
            <Badge variant="success">纯前端本地运行</Badge>
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            SparkTrans 是一款专为静态网页（SSG 文档站）与技术长文打造的纯前端浏览器翻译扩展。支持一键原地翻译与 Markdown
            全屏沉浸阅读，不依赖任何公网中转服务；也可选配本机助手{' '}
            <code className="font-mono">npx sparktrans-bridge</code> 来接入 ChatGPT 套餐一键登录。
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
          title="两套中文内置提示词 + XML 安全注入"
          description="一键翻译（JSONL + DOM 节点标记保护）与沉浸翻译（Markdown 直出流式）各自独立，用户提示词通过 <user> 标签注入，统一指定目标语言与风格。"
        />
        <ListRow
          icon={<ShieldIcon className="h-4 w-4" />}
          title="本地存储与隐私"
          description="API Key、模型配置、翻译缓存与 Token 用量全部保存在浏览器本地存储（chrome.storage.local 与 IndexedDB），不收集任何用户数据。"
        />
        <ListRow
          icon={<ClockIcon className="h-4 w-4" />}
          title="后台任务抗刷新"
          description="通过 Chrome Offscreen Worker 在后台独立调度请求，网页刷新或短暂关闭标签页不会中断正在进行的翻译任务。"
        />
      </SectionList>
    </div>
  );
}
