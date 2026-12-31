import { createClient, type Client } from "./generated/client"

export type Scope = { client: Client; projectId: string }
export function session(ticket: string, expired: () => void) {
  const client = createClient({
    baseUrl: location.origin,
    auth: ticket,
    cache: "no-store",
    redirect: "error",
  })
  client.interceptors.error.use((_problem, response) => {
    if (response?.status === 401) expired()
    if (
      response?.status === 400 &&
      typeof _problem === "object" &&
      _problem &&
      "error" in _problem &&
      typeof _problem.error === "string"
    )
      return new Error(_problem.error)
    const message =
      response?.status === 400
        ? "请核对输入内容和格式，备份恢复时请核对密码"
        : response?.status === 403
          ? "无权访问此项目或操作"
          : response?.status === 409
            ? "内容已变化，请刷新后重新核对"
            : response?.status === 404
              ? "记录已失效，请刷新列表"
              : "请求失败，请检查服务后重试"
    return new Error(message)
  })
  return client
}
export function formatDate(value?: string | null) {
  return value
    ? new Date(value).toLocaleString("zh-CN", {
        dateStyle: "medium",
        timeStyle: "short",
        hour12: false,
      })
    : "长期"
}
