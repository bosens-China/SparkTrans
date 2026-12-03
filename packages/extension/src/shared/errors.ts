import { BRIDGE_DEFAULTS, SIWC_ERROR_CODES } from '@sparktrans/shared';

function extractErrorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null) {
    if ('code' in error && typeof error.code === 'string') return error.code;
    if (
      'error' in error &&
      typeof error.error === 'object' &&
      error.error !== null &&
      'code' in error.error &&
      typeof error.error.code === 'string'
    ) {
      return error.error.code;
    }
  }
  if (error instanceof Error) {
    for (const code of Object.values(SIWC_ERROR_CODES)) {
      if (error.message.includes(code)) return code;
    }
  }
  return undefined;
}

export function connectionError(error: unknown): string {
  const code = extractErrorCode(error);
  if (code === 'pairing_required' || (error instanceof Error && error.message.includes('配对本地助手'))) {
    return '请前往供应商设置配对本地助手。';
  }
  if (code === SIWC_ERROR_CODES.usageLimitExceeded) {
    return `已达到 ChatGPT 套餐或本应用的使用限额，请前往 ChatGPT 设置查看用量（${BRIDGE_DEFAULTS.chatgptUsageUrl}）。`;
  }
  if (code === SIWC_ERROR_CODES.userNotEligible) {
    return '当前 ChatGPT 账号或工作区暂不支持套餐共享，请切换账号或改用 API Key。';
  }
  if (code === SIWC_ERROR_CODES.invalidUser || code === SIWC_ERROR_CODES.authRequired) {
    return 'ChatGPT 登录状态已失效，请前往供应商页面重新登录。';
  }
  if (code === SIWC_ERROR_CODES.scopeNotAuthorized || code === SIWC_ERROR_CODES.invalidAuthorizationContext) {
    return '当前授权缺少 ChatGPT 套餐额度权限，请重新授权。';
  }

  const status =
    typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number'
      ? error.status
      : undefined;
  if (status === 401 || status === 403) return '鉴权失败，请检查 API Key 或重新登录 ChatGPT。';
  if (status === 404) return '接口地址或模型不存在（404）。';
  if (status === 429) return '请求过于频繁，请稍后重试。';
  if (status === 400) return '请求参数无效，请检查模型和设置（400）。';
  if (status !== undefined && status >= 500) return '服务暂时不可用，请稍后重试。';
  if (
    error instanceof TypeError ||
    (error instanceof Error && /network|fetch|connection|timeout|abort/i.test(error.message + error.name))
  ) {
    if (error instanceof Error && /127\.0\.0\.1|localhost/i.test(error.message)) {
      return '未检测到本地助手，请先在终端运行 npx sparktrans-bridge，或切换其他供应商。';
    }
    return '网络不可达或请求超时，请检查接口地址。';
  }
  return '响应格式不兼容或连接失败。';
}
